from rest_framework import generics, status, permissions
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.throttling import AnonRateThrottle, UserRateThrottle
from rest_framework_simplejwt.views import TokenObtainPairView
from django.http import HttpResponse
from django.db import models
from django.utils import timezone
from django.conf import settings
from datetime import timedelta, date
from decimal import Decimal
import uuid
import hashlib
import secrets
import logging
import threading
import requests as http_requests
from django.core.mail import send_mail
from io import BytesIO
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
from reportlab.pdfgen import canvas
from .models import User, Contribution, Loan, LoanRepayment, InvestmentRecord, Notification, MukandoGroup, ShareDistribution, GroupChatMessage, MemberCreditScore, LoanRiskSnapshot, PasswordResetToken
from .serializers import (
    CustomTokenObtainPairSerializer, UserSerializer, UserRegistrationSerializer,
    ContributionSerializer, LoanSerializer, LoanRepaymentSerializer,
    InvestmentRecordSerializer, InvestmentCompleteSerializer, NotificationSerializer,
    GroupSettingsSerializer, ShareDistributionSerializer, GroupChatMessageSerializer,
    SessionSettlementSerializer, MemberCreditScoreSerializer, LoanDefaultPredictionSerializer,
    MemberCreditScoreHistorySerializer, LoanRiskSnapshotSerializer,
)
from . import ml_models

logger = logging.getLogger(__name__)

# ── Per-endpoint rate throttles ───────────────────────────────────────────────
# Each class overrides the global DefaultThrottle for its specific endpoint so
# sensitive routes are much stricter than the broad anon/user defaults.
# Rates are defined in settings.py → DEFAULT_THROTTLE_RATES keyed by `scope`.

class LoginRateThrottle(AnonRateThrottle):
    """
    5 login attempts per minute per IP address.
    Stops credential-stuffing and password-spraying attacks without locking
    out a legitimate user who simply mistyped their password a couple of times.
    """
    scope = 'login'

class ForgotPasswordRateThrottle(AnonRateThrottle):
    """
    3 OTP email requests per hour per IP address.
    Prevents an attacker from flooding a target's inbox with reset codes,
    and limits server-side email costs. 3/hour is generous for real users.
    """
    scope = 'forgot_password'

class ResetPasswordRateThrottle(AnonRateThrottle):
    """
    10 OTP submissions per minute per IP address.
    A 6-digit OTP has 1-in-1,000,000 odds per guess; combined with a 15-minute
    expiry window, 10/min still gives an attacker at most 150 guesses — far
    below the 1,000,000 needed to break the OTP by brute force.
    """
    scope = 'reset_password'

class ChangePasswordRateThrottle(UserRateThrottle):
    """
    5 change-password attempts per minute per authenticated user.
    Uses UserRateThrottle (keyed by user ID) rather than IP because the user
    is already authenticated; multiple users on the same IP should not share quota.
    """
    scope = 'change_password'


# ─────────────────────────────────────────────────────────────────────────────
# OptionalPageNumberPagination
# Custom paginator that only activates when the client explicitly requests a
# page (?page=1). Without ?page, the full queryset is returned — this preserves
# backward compatibility for existing mobile screens that fetch all rows at once.
# ─────────────────────────────────────────────────────────────────────────────
class OptionalPageNumberPagination(PageNumberPagination):
    """Paginates only when ?page is explicitly provided; falls back to returning
    the full list so existing callers (e.g. GroupContext) are unaffected."""
    page_size = 20
    page_size_query_param = 'page_size'
    max_page_size = 200

    def paginate_queryset(self, queryset, request, view=None):
        if 'page' not in request.query_params:
            return None  # return all — existing behaviour
        return super().paginate_queryset(queryset, request, view)

# Expo push notification API endpoint — documented at https://docs.expo.dev/push-notifications/
EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'


# ─────────────────────────────────────────────────────────────────────────────
# _notify() — Unified notification helper
# Creates a DB Notification row AND optionally fires an Expo push notification.
# Push is dispatched on a daemon thread so it never blocks the API response.
# The 'data' dict can carry deep-link info (e.g. {'screen': 'repay', 'loanId': '5'})
# that the mobile app uses to navigate the user directly to the relevant screen.
# ─────────────────────────────────────────────────────────────────────────────
def _notify(member, title: str, message: str, ntype: str = 'general', data: dict | None = None):
    """Create a DB notification and fire an Expo push if the member has a token.
    The HTTP call to Expo is dispatched on a daemon thread so it never blocks
    the request/response cycle.
    """
    # Always create the in-app notification row regardless of push token
    notif = Notification.objects.create(
        member=member,
        title=title,
        message=message,
        notification_type=ntype,
    )
    # Only attempt push if token is registered and looks valid
    token = getattr(member, 'expo_push_token', '') or ''
    if token.startswith('ExponentPushToken'):
        payload = {
            'to': token,
            'title': title,
            'body': message,
            'sound': 'default',
            'priority': 'high',          # wake screen + heads-up banner on Android
            'channelId': 'default',       # must match the channel created on the device
            '_displayInForeground': True, # legacy Expo Go flag — shows alert even when app is open
        }
        if data:
            payload['data'] = data  # Deep-link payload for mobile navigation

        def _send():
            try:
                http_requests.post(EXPO_PUSH_URL, json=payload, timeout=5)
            except Exception:
                # Log warning but never propagate — push failure must not affect transactions
                logger.warning('Expo push failed for user %s', member.id, exc_info=True)

        # Daemon thread: auto-exits if main process dies; doesn't block response
        threading.Thread(target=_send, daemon=True).start()
    return notif


# ─────────────────────────────────────────────────────────────────────────────
# get_default_group()
# Returns the single MukandoGroup instance used throughout the app.
# If no group exists yet (fresh install), one is created with sensible defaults.
# All views call this instead of MukandoGroup.objects.first() directly, so
# there is always exactly one group and defaults are consistent.
# ─────────────────────────────────────────────────────────────────────────────
def get_default_group():
    group = MukandoGroup.objects.first()
    if group:
        return group

    # Bootstrap: create the default group for a brand-new installation
    return MukandoGroup.objects.create(
        name='Mukando Savings Group',
        contribution_amount=Decimal('250.00'),
        contribution_cycle='monthly',
        interest_rate=Decimal('10.00'),
        late_penalty_rate=Decimal('2.00'),
    )

# ─────────────────────────────────────────────────────────────────────────────
# get_realized_interest_total()
# Only interest collected from FULLY REPAID loans counts as "realized" earnings.
# Interest on still-active (approved) loans is a receivable, not yet available
# for reinvestment, so it is excluded from this sum.
# This figure feeds the investment pool availability calculation.
# ─────────────────────────────────────────────────────────────────────────────
def get_realized_interest_total():
    return LoanRepayment.objects.filter(loan__status='repaid').aggregate(total=models.Sum('interest_portion'))['total'] or Decimal('0')


# ─────────────────────────────────────────────────────────────────────────────
# validate_session_active()
# Called before any write operation (contribution, loan request, repayment) to
# ensure the current group session is open for business.
# Also auto-closes the session if today has passed the configured end_date.
# Raises PermissionDenied (HTTP 403) if the session is closed or suspended.
# ─────────────────────────────────────────────────────────────────────────────
def validate_session_active():
    group = get_default_group()
    today = date.today()
    
    # Auto-close if today has passed the configured session end date.
    # This avoids stale open sessions from accepting transactions indefinitely.
    if group.end_date and today > group.end_date and group.session_status != 'closed':
        group.session_status = 'closed'
        group.save()
    
    if group.session_status == 'closed':
        raise permissions.PermissionDenied('This session has ended. No new transactions are allowed.')
    
    if group.session_status == 'suspended':
        raise permissions.PermissionDenied('This session is suspended. No new transactions are allowed.')
    
    # Block transactions before the session officially starts
    if group.start_date and today < group.start_date:
        raise permissions.PermissionDenied('This session has not started yet.')
    
    return True


# ─────────────────────────────────────────────────────────────────────────────
# _get_contribution_window_end()
# Calculates the last date on which contributions are accepted for this session.
# Window = session start_date + (contribution_window_months × 30 days).
# If an end_date is also set, we take the earlier of the two so the window never
# extends beyond the session boundary.
# ─────────────────────────────────────────────────────────────────────────────
def _get_contribution_window_end(group):
    if not group.start_date:
        # No start date set — fall back to the session end_date as the only limit
        return group.end_date

    window_days = max(1, int(group.contribution_window_months or 3)) * 30
    window_end = group.start_date + timedelta(days=window_days)
    if group.end_date:
        # Clamp to session end so contributions cannot outlast the session itself
        return min(window_end, group.end_date)
    return window_end


# ─────────────────────────────────────────────────────────────────────────────
# validate_contribution_window()
# Enforces that contributions can only be made within the configured window.
# Called by ContributionListCreateView.perform_create() before saving.
# ─────────────────────────────────────────────────────────────────────────────
def validate_contribution_window():
    group = get_default_group()
    today = date.today()
    contribution_window_end = _get_contribution_window_end(group)

    if group.session_status in {'closed', 'suspended'}:
        raise permissions.PermissionDenied('This session is not accepting contributions right now.')

    if contribution_window_end and today > contribution_window_end:
        raise permissions.PermissionDenied('The contribution window for this session has closed.')

    return True


# ─────────────────────────────────────────────────────────────────────────────
# _get_group_contributions()
# Returns the 'completed' contributions for a member that fall inside the current
# session's contribution window. Used by the credit-scoring engine to count only
# contributions relevant to the active session, not lifetime totals.
# ─────────────────────────────────────────────────────────────────────────────
def _get_group_contributions(member, group):
    # Start from all completed contributions for this member
    qs = Contribution.objects.filter(member=member, status='completed')
    # Narrow to those made on or after the session start date
    if group.start_date:
        qs = qs.filter(payment_date__gte=group.start_date)
    # Narrow to those made before the contribution window closes
    contribution_window_end = _get_contribution_window_end(group)
    if contribution_window_end:
        qs = qs.filter(payment_date__lte=contribution_window_end)
    return qs


# ─────────────────────────────────────────────────────────────────────────────
# _calculate_member_credit_profile()
# Core credit-scoring function. Produces a composite 0-100 score and risk label
# for a member based on four weighted dimensions:
#
#   Dimension                  Weight   What it measures
#   ─────────────────────────────────────────────────────
#   contribution_history_score  40%    Completed contributions vs expected count
#   payment_timeliness_score    30%    Loans repaid on time (no penalty) vs total loans
#   debt_capacity_score         20%    Remaining debt vs total contributions made
#   current_loan_status_score   10%    Penalty for each overdue/penalised loan
#
# Also computes:
#   max_borrowable_amount = max($100, contribution_total × 0.5 × (score/100))
#   reasons = plain-English list of factors hurting the score (for display)
#
# This dict is consumed by MemberCreditScoreView and also feeds into
# _calculate_default_prediction() as the eight ML model features.
# ─────────────────────────────────────────────────────────────────────────────
def _calculate_member_credit_profile(member, group):
    today = date.today()
    # Get only in-window completed contributions for this member/session
    contributions = _get_group_contributions(member, group)
    completed_count = contributions.count()
    contribution_total = contributions.aggregate(total=models.Sum('amount'))['total'] or Decimal('0')

    # Expected payments per session window based on cycle frequency
    # e.g. monthly × 3-month window = 3 expected payments
    cycle_multipliers = {
        'weekly': 4,    # ≈4 weeks per month
        'bi-weekly': 2, # 2 bi-weekly periods per month
        'monthly': 1,
    }
    expected_count = max(1, (group.contribution_window_months or 3) * cycle_multipliers.get(group.contribution_cycle, 1))
    # Cap at 100 — being ahead of schedule doesn't inflate the score
    contribution_history_score = min(100, round((completed_count / expected_count) * 100))

    # ── Payment timeliness analysis ─────────────────────────────────────────
    loans = Loan.objects.filter(member=member, status__in=['approved', 'repaid'])
    outstanding_principal = Decimal('0')
    overdue_active_loans = 0    # Active loans where today > due_date and not fully repaid
    repaid_without_penalty = 0  # Clean repayments — loan closed with no late penalty
    repaid_with_penalty = 0     # Repayments where total_repayable included a late penalty

    for loan in loans:
        # Only count the principal portion repaid (not interest/penalty) against outstanding
        principal_repaid = min(Decimal(str(loan.amount_repaid)), Decimal(str(loan.amount)))
        principal_outstanding = max(Decimal(str(loan.amount)) - principal_repaid, Decimal('0'))
        outstanding_principal += principal_outstanding

        # Determine if a late penalty was ever added: total_repayable > principal + base_interest
        base_interest = Decimal(str(loan.amount)) * Decimal(str(loan.interest_rate or Decimal('0'))) / Decimal('100')
        had_penalty = Decimal(str(loan.total_repayable)) > (Decimal(str(loan.amount)) + base_interest)
        is_overdue_now = loan.due_date and loan.due_date < today and Decimal(str(loan.amount_repaid)) < Decimal(str(loan.total_repayable))

        if loan.status == 'repaid':
            if had_penalty:
                repaid_with_penalty += 1
            else:
                repaid_without_penalty += 1
        elif is_overdue_now:
            overdue_active_loans += 1

    # timeliness = on-time loans / total loans (including still-active clean ones)
    total_loans = max(1, loans.count())
    on_time_loans = repaid_without_penalty + max(0, loans.filter(status='approved').count() - overdue_active_loans)
    payment_timeliness_score = min(100, round((on_time_loans / total_loans) * 100))

    # ── Debt capacity analysis ──────────────────────────────────────────────
    # High debt-to-contribution ratio is a risk signal
    debt_ratio = float(outstanding_principal / max(contribution_total, Decimal('1')))
    debt_capacity_score = max(0, min(100, round(100 - (debt_ratio * 100))))

    # ── Current loan status score ────────────────────────────────────────────
    # Deduct 35 points per overdue active loan, 10 points per penalised repaid loan
    current_loan_status_score = max(0, 100 - (overdue_active_loans * 35) - (repaid_with_penalty * 10))

    # ── Weighted composite score ─────────────────────────────────────────────
    weighted_score = round(
        (contribution_history_score * 0.4)
        + (payment_timeliness_score * 0.3)
        + (debt_capacity_score * 0.2)
        + (current_loan_status_score * 0.1)
    )
    score = max(0, min(100, weighted_score))

    # Map score to risk label
    risk_level = 'LOW' if score >= 80 else 'MEDIUM' if score >= 60 else 'HIGH'

    # Maximum amount the member is allowed to borrow at this score
    max_borrowable_amount = max(Decimal('100.00'), (contribution_total * Decimal('0.5') * (Decimal(str(score)) / Decimal('100'))).quantize(Decimal('0.01')))

    # Build plain-English reasons for any negative score drivers
    reasons = []
    if completed_count == 0:
        reasons.append('No completed contributions yet.')
    if overdue_active_loans > 0:
        reasons.append(f'{overdue_active_loans} overdue loan(s) active.')
    if repaid_with_penalty > 0:
        reasons.append('One or more loans were repaid with late penalties.')
    if contribution_history_score < 70:
        reasons.append('Contribution consistency is below target.')
    if debt_capacity_score < 70:
        reasons.append('Outstanding debt is high relative to contribution history.')

    return {
        'memberId': str(member.id),
        'memberName': member.get_full_name() or member.username,
        'score': score,
        'riskLevel': risk_level,
        'maxBorrowableAmount': max_borrowable_amount,
        'contributionHistoryScore': contribution_history_score,
        'paymentTimelinessScore': payment_timeliness_score,
        'debtCapacityScore': debt_capacity_score,
        'currentLoanStatusScore': current_loan_status_score,
        'reasons': reasons or ['Healthy repayment and contribution behavior.'],
        'outstandingPrincipal': outstanding_principal,
        'contributionTotal': contribution_total,
    }


def _save_member_credit_score_snapshot(member, group, profile_data):
    """Save a credit score snapshot to the database for ML-like historical analysis.
    
    Called by MemberCreditScoreView every time a score is fetched. Over time these
    snapshots form the labelled dataset that ml_models.prepare_training_data() uses
    to train the Random Forest default-prediction model once REAL_DATA_THRESHOLD (100)
    rows exist. Failures are silently swallowed so a snapshot error never breaks the
    score API response.
    """
    try:
        MemberCreditScore.objects.create(
            member=member,
            group=group,
            score=profile_data['score'],
            risk_level=profile_data['riskLevel'],
            max_borrowable=profile_data['maxBorrowableAmount'],
            contribution_streak=0,  # Could be calculated more precisely if needed
            payment_on_time_rate=Decimal(str(profile_data['paymentTimelinessScore'])),
            factors_json={
                'contribution_history': profile_data['contributionHistoryScore'],
                'payment_timeliness': profile_data['paymentTimelinessScore'],
                'debt_capacity': profile_data['debtCapacityScore'],
                'loan_status': profile_data['currentLoanStatusScore'],
            }
        )
    except Exception as e:
        # Log but don't fail the API call if snapshot persistence fails
        print(f"Failed to save credit score snapshot: {e}")


def _save_loan_risk_snapshot(loan, prediction_data):
    """Save a loan risk prediction snapshot to the database for ML-like historical analysis.
    
    Called by LoanDefaultPredictionView every time a risk score is fetched.
    Stores the ML model output (probability, risk_level, reasons, feature importances)
    against the loan so the admin can track how the risk profile changed over time.
    Failures are silently swallowed so a snapshot error never breaks the prediction API.
    """
    try:
        LoanRiskSnapshot.objects.create(
            loan=loan,
            default_probability=prediction_data['probability'],
            risk_level=prediction_data['riskLevel'],
            red_flags=prediction_data['reasons'],
            feature_importances_json=prediction_data.get('featureImportances', {}),
        )
    except Exception as e:
        # Log but don't fail the API call if snapshot persistence fails
        print(f"Failed to save loan risk snapshot: {e}")


def _build_risk_reason_breakdown(profile, probability):
    breakdown = []

    if profile['contributionHistoryScore'] < 70:
        breakdown.append({
            'factor': 'contribution_history',
            'value': profile['contributionHistoryScore'],
            'impact': 'negative',
            'message': 'Contribution consistency is below target.',
        })
    if profile['paymentTimelinessScore'] < 70:
        breakdown.append({
            'factor': 'payment_timeliness',
            'value': profile['paymentTimelinessScore'],
            'impact': 'negative',
            'message': 'Payment timeliness is weak relative to peers.',
        })
    if profile['debtCapacityScore'] < 70:
        breakdown.append({
            'factor': 'debt_capacity',
            'value': profile['debtCapacityScore'],
            'impact': 'negative',
            'message': 'Outstanding debt is high versus contribution history.',
        })
    if profile['currentLoanStatusScore'] < 70:
        breakdown.append({
            'factor': 'loan_status',
            'value': profile['currentLoanStatusScore'],
            'impact': 'negative',
            'message': 'Current loan status suggests repayment pressure.',
        })
    if probability >= 80:
        breakdown.append({
            'factor': 'ml_probability',
            'value': probability,
            'impact': 'critical',
            'message': 'ML model places the loan in the critical risk band.',
        })
    elif probability >= 60:
        breakdown.append({
            'factor': 'ml_probability',
            'value': probability,
            'impact': 'warning',
            'message': 'ML model places the loan in an elevated risk band.',
        })

    return breakdown


# ─────────────────────────────────────────────────────────────────────────────
# _calculate_default_prediction()
# Builds the 8-feature vector required by the ML model and calls
# ml_models.predict_default_probability(). Returns a rich dict with:
#   - probability (0-100), riskLevel, confidence interval
#   - human-readable reasons and factor breakdown
#   - credit score and max borrowable amount for context
#   - ML method used ('ml_model' or 'rule_based' fallback)
#
# Feature mapping to the 8-feature Random Forest model:
#   1. contribution_history  (from credit profile)
#   2. payment_timeliness    (from credit profile)
#   3. debt_capacity         (from credit profile)
#   4. loan_status           (from credit profile)
#   5. affordability_ratio   = loan.amount / max_borrowable
#   6. repaid_loans_count    = number of fully repaid loans ever
#   7. days_since_last_contribution  (capped at 365)
#   8. days_since_last_repayment     (capped at 365)
# ─────────────────────────────────────────────────────────────────────────────
def _calculate_default_prediction(loan):
    group = loan.group or get_default_group()
    member = loan.member
    profile = _calculate_member_credit_profile(member, group)
    today = date.today()

    # Compute expanded features for 8-feature ML model
    max_borrowable = float(profile['maxBorrowableAmount'])
    # affordability_ratio > 1 means the loan exceeds the member's recommended limit
    affordability_ratio = float(loan.amount) / max(max_borrowable, 1.0)
    repaid_loans_count = float(Loan.objects.filter(member=member, status='repaid').count())
    last_contrib = Contribution.objects.filter(
        member=member, status__in=['completed', 'late']
    ).order_by('-payment_date').first()
    # Default to 90 days if no contribution history; cap at 365 to keep feature range bounded
    days_since_last_contribution = min(
        float((today - last_contrib.payment_date).days) if last_contrib else 90.0, 365.0
    )
    last_repayment = LoanRepayment.objects.filter(
        loan__member=member
    ).order_by('-repayment_date').first()
    # Default to 180 days if no repayment history; cap at 365
    days_since_last_repayment = min(
        float((today - last_repayment.repayment_date).days) if last_repayment else 180.0, 365.0
    )

    # Call ML model (or rule-based fallback) with the 8-feature vector
    ml_prediction = ml_models.predict_default_probability(
        contribution_history=profile['contributionHistoryScore'],
        payment_timeliness=profile['paymentTimelinessScore'],
        debt_capacity=profile['debtCapacityScore'],
        loan_status=profile['currentLoanStatusScore'],
        affordability_ratio=affordability_ratio,
        repaid_loans_count=repaid_loans_count,
        days_since_last_contribution=days_since_last_contribution,
        days_since_last_repayment=days_since_last_repayment,
    )
    
    probability = ml_prediction['probability']
    confidence_lower = ml_prediction['confidence_lower']
    confidence_upper = ml_prediction['confidence_upper']
    
    # Risk level based on ML probability thresholds
    risk_level = 'CRITICAL' if probability >= 80 else 'HIGH' if probability >= 60 else 'MEDIUM' if probability >= 35 else 'LOW'

    # Start with credit-profile reasons, then prepend ML-specific messages
    reasons = list(profile['reasons'])
    
    if probability >= 80:
        reasons.insert(0, f'ML model predicts critical default risk ({probability}%).')
    elif probability >= 60:
        reasons.insert(0, f'ML model predicts elevated default risk ({probability}%).')
    
    # Add loan-specific context on top of member-level reasons
    amount_ratio = float(Decimal(str(loan.amount)) / max(profile['maxBorrowableAmount'], Decimal('1')))
    if amount_ratio > 1.0:
        reasons.append(f'Requested amount ({amount_ratio:.1f}x) exceeds recommended limit.')
    
    if loan.due_date and today > loan.due_date and Decimal(str(loan.amount_repaid)) < Decimal(str(loan.total_repayable)):
        reasons.append('Loan is already overdue.')
    
    if loan.duration in {'bi-weekly', 'monthly'}:
        reasons.append('Longer repayment duration increases exposure.')

    # Build structured breakdown for the mobile risk detail screen
    reason_breakdown = _build_risk_reason_breakdown(profile, probability)

    return {
        'loanId': str(loan.id),
        'memberId': str(member.id),
        'memberName': member.get_full_name() or member.username,
        'probability': probability,
        'confidence_lower': confidence_lower,
        'confidence_upper': confidence_upper,
        'riskLevel': risk_level,
        'reasons': reasons,
        'reasonBreakdown': reason_breakdown,
        'creditScore': profile['score'],
        'maxBorrowableAmount': profile['maxBorrowableAmount'],
        'featureImportances': ml_prediction.get('feature_importances', {}),
        'mlMethod': ml_prediction['method'],
    }


def _build_session_settlement_summary(group):
    session_start = group.start_date
    session_end = group.end_date or date.today()

    contributions_qs = Contribution.objects.filter(status='completed')
    loans_qs = Loan.objects.filter(status__in=['approved', 'repaid'])
    repayments_qs = LoanRepayment.objects.select_related('loan').all()
    investments_qs = InvestmentRecord.objects.all()

    if session_start:
        contributions_qs = contributions_qs.filter(payment_date__gte=session_start)
        loans_qs = loans_qs.filter(request_date__gte=session_start)
        repayments_qs = repayments_qs.filter(repayment_date__gte=session_start)
        investments_qs = investments_qs.filter(entered_date__gte=session_start)

    if session_end:
        contributions_qs = contributions_qs.filter(payment_date__lte=session_end)
        loans_qs = loans_qs.filter(request_date__lte=session_end)
        repayments_qs = repayments_qs.filter(repayment_date__lte=session_end)
        investments_qs = investments_qs.filter(entered_date__lte=session_end)

    contribution_total = contributions_qs.aggregate(total=models.Sum('amount'))['total'] or Decimal('0')
    total_loaned_out = loans_qs.aggregate(total=models.Sum('amount'))['total'] or Decimal('0')

    outstanding_principal = Decimal('0')
    outstanding_arrears = Decimal('0')
    interest_collected = Decimal('0')
    late_penalty_collected = Decimal('0')
    outstanding_loans = []

    for loan in loans_qs:
        principal_repaid = min(Decimal(str(loan.amount_repaid)), Decimal(str(loan.amount)))
        principal_outstanding = max(Decimal(str(loan.amount)) - principal_repaid, Decimal('0'))
        arrears = max(Decimal(str(loan.total_repayable)) - Decimal(str(loan.amount_repaid)), Decimal('0'))

        loan_interest_paid = repayments_qs.filter(loan=loan).aggregate(total=models.Sum('interest_portion'))['total'] or Decimal('0')
        base_interest_due = Decimal(str(loan.amount)) * Decimal(str(loan.interest_rate or Decimal('0'))) / Decimal('100')
        penalty_due = Decimal('0')
        if loan.due_date and loan.due_date < session_end:
            penalty_due = Decimal(str(loan.amount)) * Decimal(str(group.late_penalty_rate or Decimal('0'))) / Decimal('100')

        interest_collected += loan_interest_paid
        late_penalty_collected += max(min(loan_interest_paid - base_interest_due, penalty_due), Decimal('0'))
        outstanding_principal += principal_outstanding
        outstanding_arrears += arrears

        if arrears > 0:
            outstanding_loans.append({
                'loanId': str(loan.id),
                'memberName': loan.member.get_full_name() or loan.member.username,
                'originalAmount': loan.amount,
                'outstandingPrincipal': principal_outstanding,
                'totalRepayable': loan.total_repayable,
                'amountRepaid': loan.amount_repaid,
                'arrears': arrears,
            })

    active_investment_capital = investments_qs.filter(status='active').aggregate(total=models.Sum('budgeted_capital'))['total'] or Decimal('0')
    completed_investment_profit = investments_qs.filter(status='complete').aggregate(total=models.Sum('actual_profit'))['total'] or Decimal('0')
    investment_pool_available = interest_collected - active_investment_capital + completed_investment_profit
    money_at_hand = contribution_total - outstanding_principal
    total_proceeds = money_at_hand + investment_pool_available

    active_members = User.objects.filter(status='active').count()
    share_per_member = (total_proceeds / Decimal(str(active_members))) if active_members else Decimal('0')

    summary = {
        'groupName': group.name,
        'sessionStatus': group.session_status,
        'startDate': session_start,
        'endDate': session_end,
        'contributionTotal': contribution_total,
        'totalLoanedOut': total_loaned_out,
        'totalRepaid': repayments_qs.aggregate(total=models.Sum('amount'))['total'] or Decimal('0'),
        'interestCollected': interest_collected,
        'latePenaltyCollected': late_penalty_collected,
        'outstandingPrincipal': outstanding_principal,
        'outstandingArrears': outstanding_arrears,
        'investmentPoolAvailable': investment_pool_available,
        'totalProceeds': total_proceeds,
        'activeMembers': active_members,
        'sharePerMember': share_per_member,
        'settlementReady': outstanding_arrears <= 0,
        'outstandingLoans': outstanding_loans,
    }
    return summary


class GroupSettingsView(APIView):
    # Public read, admin-only update for core group parameters.
    def get(self, request):
        group = get_default_group()
        serializer = GroupSettingsSerializer(group)
        return Response(serializer.data)
        
    def patch(self, request):
        if request.user.role != 'admin':
            return Response({'detail': 'Only admins can update group settings.'}, status=status.HTTP_403_FORBIDDEN)

        group = get_default_group()
        serializer = GroupSettingsSerializer(group, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)


class SessionSettlementView(APIView):
    def get(self, request):
        if request.user.role != 'admin':
            return Response({'detail': 'Only admins can view settlement summaries.'}, status=status.HTTP_403_FORBIDDEN)

        group = get_default_group()
        summary = _build_session_settlement_summary(group)
        serializer = SessionSettlementSerializer(summary)
        return Response(serializer.data)

    def post(self, request):
        if request.user.role != 'admin':
            return Response({'detail': 'Only admins can close sessions.'}, status=status.HTTP_403_FORBIDDEN)

        group = get_default_group()
        if not group.start_date:
            return Response({'detail': 'Set a session start date before closing the session.'}, status=status.HTTP_400_BAD_REQUEST)

        today = date.today()
        if group.session_status != 'closed':
            group.session_status = 'closed'
            group.end_date = today
            group.save(update_fields=['session_status', 'end_date'])

        summary = _build_session_settlement_summary(group)

        recipients = group.members.all()
        for member in recipients:
            _notify(
                member=member,
                title='Session Closed',
                message=f'The {group.name} session has been closed. Settlement summary is now available.',
                ntype='admin',
            )

        serializer = SessionSettlementSerializer(summary)
        return Response({'message': 'Session closed successfully.', 'summary': serializer.data})


class SessionSettlementPdfView(APIView):
    def get(self, request):
        if request.user.role != 'admin':
            return Response({'detail': 'Only admins can download settlement reports.'}, status=status.HTTP_403_FORBIDDEN)

        group = get_default_group()
        summary = _build_session_settlement_summary(group)

        buffer = BytesIO()
        doc = SimpleDocTemplate(
            buffer,
            pagesize=A4,
            leftMargin=14 * mm,
            rightMargin=14 * mm,
            topMargin=12 * mm,
            bottomMargin=12 * mm,
            title=f"{group.name} Settlement Report",
        )
        styles = getSampleStyleSheet()
        title_style = ParagraphStyle(
            'SettlementTitle',
            parent=styles['Heading1'],
            fontSize=18,
            leading=22,
            textColor=colors.HexColor('#0F172A'),
            spaceAfter=4,
        )
        subtitle_style = ParagraphStyle(
            'SettlementSubtitle',
            parent=styles['Normal'],
            fontSize=10,
            leading=13,
            textColor=colors.HexColor('#475569'),
            spaceAfter=10,
        )
        section_style = ParagraphStyle(
            'SettlementSection',
            parent=styles['Heading3'],
            fontSize=11,
            leading=14,
            textColor=colors.HexColor('#111827'),
            spaceBefore=8,
            spaceAfter=6,
        )
        body_style = ParagraphStyle(
            'SettlementBody',
            parent=styles['Normal'],
            fontSize=9,
            leading=12,
            textColor=colors.HexColor('#111827'),
        )

        def money(value):
            return f"${Decimal(value or 0):,.2f}"

        def styled_table(rows, col_widths=None):
            table = Table(rows, colWidths=col_widths, repeatRows=1)
            table.setStyle(TableStyle([
                ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#E2E8F0')),
                ('TEXTCOLOR', (0, 0), (-1, 0), colors.HexColor('#0F172A')),
                ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
                ('FONTSIZE', (0, 0), (-1, 0), 9),
                ('GRID', (0, 0), (-1, -1), 0.35, colors.HexColor('#CBD5E1')),
                ('FONTSIZE', (0, 1), (-1, -1), 8.5),
                ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F8FAFC')]),
                ('TOPPADDING', (0, 0), (-1, -1), 4),
                ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
                ('LEFTPADDING', (0, 0), (-1, -1), 5),
                ('RIGHTPADDING', (0, 0), (-1, -1), 5),
            ]))
            return table

        content_width = A4[0] - doc.leftMargin - doc.rightMargin
        outstanding_loans = summary['outstandingLoans'] or []

        story = [
            Paragraph(f"{group.name} - Settlement Report", title_style),
            Paragraph(
                f"Session: {summary['startDate'] or 'Not set'} to {summary['endDate'] or 'Open'}<br/>Generated: {timezone.now().strftime('%Y-%m-%d %H:%M')}",
                subtitle_style,
            ),
            styled_table([
                ['Session Status', 'Settlement Ready', 'Active Members'],
                [str(summary['sessionStatus']).title(), 'Yes' if summary['settlementReady'] else 'No', str(summary['activeMembers'])],
            ], [content_width * 0.34, content_width * 0.33, content_width * 0.33]),
            Spacer(1, 6),
            Paragraph('Financial Summary', section_style),
            styled_table([
                ['Metric', 'Value'],
                ['Contribution Total', money(summary['contributionTotal'])],
                ['Total Loaned Out', money(summary['totalLoanedOut'])],
                ['Total Repaid', money(summary['totalRepaid'])],
                ['Interest Collected', money(summary['interestCollected'])],
                ['Late Penalty Collected', money(summary['latePenaltyCollected'])],
                ['Outstanding Principal', money(summary['outstandingPrincipal'])],
                ['Outstanding Arrears', money(summary['outstandingArrears'])],
                ['Investment Pool', money(summary['investmentPoolAvailable'])],
                ['Total Proceeds', money(summary['totalProceeds'])],
                ['Share Per Member', money(summary['sharePerMember'])],
            ], [content_width * 0.52, content_width * 0.48]),
        ]

        loan_rows = [['Member', 'Original', 'Principal O/S', 'Total Repayable', 'Repaid', 'Arrears']]
        if outstanding_loans:
            for item in outstanding_loans:
                loan_rows.append([
                    item['memberName'],
                    money(item['originalAmount']),
                    money(item['outstandingPrincipal']),
                    money(item['totalRepayable']),
                    money(item['amountRepaid']),
                    money(item['arrears']),
                ])
        else:
            loan_rows.append(['No outstanding loans', '-', '-', '-', '-', '-'])

        story.extend([
            Spacer(1, 8),
            Paragraph('Outstanding Loans', section_style),
            styled_table(loan_rows, [content_width * 0.23, content_width * 0.12, content_width * 0.14, content_width * 0.16, content_width * 0.13, content_width * 0.12]),
            Spacer(1, 8),
            Paragraph('Settlement Notes', section_style),
            Paragraph(
                'This report summarizes the closed session state. Use the settlement preview in Admin to review balances before final closure.',
                body_style,
            ),
        ])

        doc.build(story)
        buffer.seek(0)

        response = HttpResponse(buffer.getvalue(), content_type='application/pdf')
        response['Content-Disposition'] = f'attachment; filename="settlement_report_{group.name.replace(" ", "_")}.pdf"'
        return response


class MemberCreditScoreView(APIView):
    def get(self, request, pk):
        if request.user.role != 'admin' and str(request.user.id) != str(pk):
            return Response({'detail': 'You can only view your own credit score.'}, status=status.HTTP_403_FORBIDDEN)

        try:
            member = User.objects.get(pk=pk)
        except User.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)

        group = get_default_group()
        summary = _calculate_member_credit_profile(member, group)
        
        # Persist the snapshot for ML-like historical analysis
        _save_member_credit_score_snapshot(member, group, summary)
        
        serializer = MemberCreditScoreSerializer(summary)
        return Response(serializer.data)


class LoanDefaultPredictionView(APIView):
    def get(self, request, pk):
        try:
            loan = Loan.objects.select_related('member', 'group').get(pk=pk)
        except Loan.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)

        if request.user.role != 'admin' and str(request.user.id) != str(loan.member_id):
            return Response({'detail': 'You can only view predictions for your own loans.'}, status=status.HTTP_403_FORBIDDEN)

        summary = _calculate_default_prediction(loan)
        
        # Persist the snapshot for ML-like historical analysis
        _save_loan_risk_snapshot(loan, summary)
        
        serializer = LoanDefaultPredictionSerializer(summary)
        return Response(serializer.data)


# API endpoint to retrieve historical credit score snapshots for a member
class MemberCreditScoreHistoryView(generics.ListAPIView):
    serializer_class = MemberCreditScoreHistorySerializer
    permission_classes = [permissions.IsAuthenticated]
    pagination_class = None
    
    def get_queryset(self):
        member_id = self.kwargs.get('pk')
        try:
            member = User.objects.get(pk=member_id)
        except User.DoesNotExist:
            return MemberCreditScore.objects.none()
        
        # Only allow admin or the member themselves to view their score history
        if self.request.user.role != 'admin' and str(self.request.user.id) != str(member_id):
            return MemberCreditScore.objects.none()
        
        return MemberCreditScore.objects.filter(member_id=member_id).order_by('-calculated_at')[:100]


# API endpoint to retrieve historical risk prediction snapshots for a loan
class LoanRiskHistoryView(generics.ListAPIView):
    serializer_class = LoanRiskSnapshotSerializer
    permission_classes = [permissions.IsAuthenticated]
    pagination_class = None
    
    def get_queryset(self):
        loan_id = self.kwargs.get('pk')
        try:
            loan = Loan.objects.select_related('member').get(pk=loan_id)
        except Loan.DoesNotExist:
            return LoanRiskSnapshot.objects.none()
        
        # Only allow admin or the member who owns the loan to view its risk history
        if self.request.user.role != 'admin' and str(self.request.user.id) != str(loan.member_id):
            return LoanRiskSnapshot.objects.none()
        
        return LoanRiskSnapshot.objects.filter(loan_id=loan_id).order_by('-calculated_at')[:100]


class CustomTokenObtainPairView(TokenObtainPairView):
    serializer_class = CustomTokenObtainPairSerializer
    permission_classes = [permissions.AllowAny]
    # Override the global default with the stricter login-specific throttle.
    throttle_classes = [LoginRateThrottle]

    def post(self, request, *args, **kwargs):
        # Preserve JWT response behavior, then apply additional business checks/auditing.
        response = super().post(request, *args, **kwargs)
        if response.status_code == 200:
            identifier = request.data.get('username') or request.data.get('email')
            user = User.objects.filter(email__iexact=identifier).first() if identifier else None
            if user is None and identifier:
                user = User.objects.filter(username__iexact=identifier).first()
            if user is None:
                return response
            if user.status == 'suspended':
                return Response({'detail': 'Your account is suspended. Contact admin.'}, status=status.HTTP_403_FORBIDDEN)
            # Prevent login for accounts still awaiting admin approval.
            if user.status == 'pending':
                return Response({'detail': 'Your account is pending approval by an administrator. You will be able to log in once approved.'}, status=status.HTTP_403_FORBIDDEN)
            _notify(member=user, title='Login Successful', message=f'Welcome back, {user.get_full_name()}! You have successfully logged in.', ntype='general')
        return response

class RegisterView(generics.CreateAPIView):
    permission_classes = [permissions.AllowAny]
    serializer_class = UserRegistrationSerializer

    def post(self, request, *args, **kwargs):
        # New registrants are automatically linked to the default group.
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        group = get_default_group()
        group.members.add(user)
        _notify(
            member=user,
            title='Welcome to Mukando!',
            message=f'Hi {user.get_full_name() or user.username}, your account has been created and is awaiting admin activation.',
            ntype='general',
        )
        for admin in User.objects.filter(role='admin'):
            _notify(
                member=admin,
                title='New Member Registration',
                message=f'{user.get_full_name() or user.username} has registered and is awaiting account activation.',
                ntype='admin',
            )
        return Response({'message': f'Welcome to Mukando, {user.get_full_name()}!'}, status=status.HTTP_201_CREATED)

class ForgotPasswordView(APIView):
    permission_classes = [permissions.AllowAny]
    # Rate-limit OTP email dispatch to prevent inbox flooding and email-cost abuse.
    throttle_classes = [ForgotPasswordRateThrottle]

    def post(self, request):
        email = (request.data.get('email') or '').strip().lower()
        if not email:
            return Response({'detail': 'Email is required.'}, status=status.HTTP_400_BAD_REQUEST)

        # Security: always return the same message whether the email exists or not.
        # This prevents user enumeration attacks (attacker cannot tell if email is registered).
        SAFE_MSG = 'If an account exists with that email, a 6-digit reset code has been sent.'

        try:
            user = User.objects.get(email__iexact=email)
        except User.DoesNotExist:
            # Return success-looking response even for unknown emails
            return Response({'message': SAFE_MSG})

        # Invalidate any existing unused tokens to prevent multiple valid OTPs at once
        PasswordResetToken.objects.filter(user=user, used=False).delete()

        # Generate cryptographically secure 6-digit OTP using Python's secrets module.
        # secrets.randbelow() is safer than random.randint() for security-sensitive values.
        otp = f'{secrets.randbelow(1000000):06d}'
        # Store only the SHA-256 hash — if the DB is ever leaked, raw OTPs cannot be extracted
        token_hash = hashlib.sha256(otp.encode()).hexdigest()
        expires_at = timezone.now() + timedelta(minutes=15)
        PasswordResetToken.objects.create(user=user, token_hash=token_hash, expires_at=expires_at)

        # Email the raw OTP to the user — this is the only place the plain OTP exists
        try:
            send_mail(
                subject='Mukando — Your Password Reset Code',
                message=(
                    f'Hi {user.get_full_name() or user.username},\n\n'
                    f'Your password reset code is:\n\n    {otp}\n\n'
                    'This code expires in 15 minutes. Do not share it with anyone.\n\n'
                    'If you did not request a password reset, you can safely ignore this email.\n\n'
                    '— The Mukando Team'
                ),
                from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@mukando.app'),
                recipient_list=[user.email],
                fail_silently=False,
            )
        except Exception:
            logger.exception('Failed to send password reset email to %s', email)
            return Response(
                {'detail': 'Could not send reset email. Please try again later.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        return Response({'message': SAFE_MSG})


class ResetPasswordView(APIView):
    permission_classes = [permissions.AllowAny]
    # Limit OTP brute-force guesses; combined with 15-min expiry makes cracking infeasible.
    throttle_classes = [ResetPasswordRateThrottle]

    def post(self, request):
        email    = (request.data.get('email') or '').strip().lower()
        otp      = (request.data.get('otp') or '').strip()
        password = (request.data.get('password') or '').strip()

        if not all([email, otp, password]):
            return Response({'detail': 'Email, code, and new password are all required.'}, status=status.HTTP_400_BAD_REQUEST)

        if len(password) < 8:
            return Response({'detail': 'Password must be at least 8 characters.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            user = User.objects.get(email__iexact=email)
        except User.DoesNotExist:
            # Use the same generic error to avoid leaking whether the email is registered
            return Response({'detail': 'Invalid or expired reset code.'}, status=status.HTTP_400_BAD_REQUEST)

        # Hash the submitted OTP to compare against the stored hash (never store raw OTP)
        token_hash = hashlib.sha256(otp.encode()).hexdigest()
        token = PasswordResetToken.objects.filter(
            user=user,
            token_hash=token_hash,
            used=False,
            expires_at__gt=timezone.now(),
        ).first()

        if not token:
            return Response({'detail': 'Invalid or expired reset code.'}, status=status.HTTP_400_BAD_REQUEST)

        # Mark token as used BEFORE changing password to prevent replay attacks.
        # If password save fails, the token is still consumed so a new OTP must be requested.
        token.used = True
        token.save(update_fields=['used'])

        user.set_password(password)
        user.save(update_fields=['password'])

        _notify(
            member=user,
            title='Password Changed',
            message='Your Mukando account password was successfully reset. If this was not you, contact your admin immediately.',
            ntype='general',
        )

        return Response({'message': 'Password reset successfully. You can now log in.'})

class MeView(generics.RetrieveUpdateAPIView):
    serializer_class = UserSerializer
    def get_object(self): return self.request.user


class PushTokenUpdateView(APIView):
    """Register or clear the Expo push token for the authenticated user."""

    def post(self, request):
        token = (request.data.get('expo_push_token') or '').strip()
        if token and not token.startswith('ExponentPushToken'):
            return Response({'detail': 'Invalid Expo push token format.'}, status=status.HTTP_400_BAD_REQUEST)
        request.user.expo_push_token = token
        request.user.save(update_fields=['expo_push_token'])
        return Response({'detail': 'Push token updated.'})

class MemberListView(generics.ListAPIView):
    serializer_class = UserSerializer
    def get_queryset(self): return User.objects.all().order_by('-date_joined_group', '-id')

class MemberDetailView(generics.RetrieveUpdateAPIView):
    serializer_class = UserSerializer
    queryset = User.objects.all()
    def perform_update(self, serializer):
        user = serializer.save()
        new_status = serializer.validated_data.get('status')
        if new_status:
            _notify(member=user, title=f'Account {new_status.capitalize()}', message=f'Your account has been {new_status} by the administrator.', ntype='admin')

class ContributionListCreateView(generics.ListCreateAPIView):
    serializer_class = ContributionSerializer
    pagination_class = OptionalPageNumberPagination

    def get_queryset(self):
        qs = Contribution.objects.all().order_by('-payment_date', '-id')
        member_id = self.request.query_params.get('member_id')
        if member_id == 'me':
            qs = qs.filter(member=self.request.user)
        elif member_id:
            qs = qs.filter(member_id=member_id)
        return qs

    def perform_create(self, serializer):
        validate_contribution_window()
        validate_session_active()
        group = get_default_group()
        receipt = f'MKD-{uuid.uuid4().hex[:6].upper()}'
        contrib = serializer.save(member=self.request.user, group=group, receipt_number=receipt)
        _notify(member=self.request.user, title='Contribution Recorded', message=f'Your contribution of ${contrib.amount} has been recorded. Receipt: {receipt}', ntype='payment')

class LoanListCreateView(generics.ListCreateAPIView):
    serializer_class = LoanSerializer
    pagination_class = OptionalPageNumberPagination

    def get_queryset(self):
        qs = Loan.objects.all().order_by('-request_date', '-id')
        member_id = self.request.query_params.get('member_id')
        if member_id == 'me':
            qs = qs.filter(member=self.request.user)
        elif member_id:
            qs = qs.filter(member_id=member_id)
        return qs

    def perform_create(self, serializer):
        # Guard: session must be open before any new loan request
        validate_session_active()

        # Eligibility rule 1: suspended users cannot borrow.
        if self.request.user.status == 'suspended':
            raise permissions.PermissionDenied('Suspended members cannot request loans.')

        # Eligibility rule 2: user must have at least one completed contribution.
        # Ensures borrowers have financial commitment to the group first.
        has_completed_contribution = Contribution.objects.filter(
            member=self.request.user,
            status='completed'
        ).exists()
        if not has_completed_contribution:
            raise permissions.PermissionDenied('You are not eligible for a loan until you make at least one contribution.')

        # Eligibility rule 3: only one active outstanding loan at a time.
        # Prevents members from stacking multiple loans before repaying existing debt.
        has_outstanding_loan = Loan.objects.filter(
            member=self.request.user,
            status='approved'
        ).exclude(amount_repaid__gte=models.F('total_repayable')).exists()
        if has_outstanding_loan:
            raise permissions.PermissionDenied('You are not eligible for a new loan while you still have an outstanding loan balance.')

        group = get_default_group()
        amount = serializer.validated_data['amount']

        # Lock in the interest rate at request time using the group's current rate
        interest = float(group.interest_rate) / 100
        total = float(amount) * (1 + interest)
        loan = serializer.save(member=self.request.user, group=group, interest_rate=group.interest_rate, total_repayable=total)
        _notify(member=self.request.user, title='Loan Request Submitted', message=f'Your loan request of ${amount} is under review.', ntype='loan')
        # Also alert all admins so they can action the approval quickly
        for admin in User.objects.filter(role='admin'):
            _notify(member=admin, title='New Loan Request', message=f'{self.request.user.get_full_name()} has requested a loan of ${amount}.', ntype='admin')

class LoanApproveView(APIView):
    def post(self, request, pk):
        try:
            loan = Loan.objects.get(pk=pk)
        except Loan.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)

        # ── Liquidity guard ──────────────────────────────────────────────────
        # Prevent approving a loan that would exceed the pool of available cash.
        # Available cash = total contributions − principal already loaned out.
        # This ensures the group never lends money it doesn't have.
        contribution_total = Contribution.objects.filter(status='completed').aggregate(total=models.Sum('amount'))['total'] or Decimal('0')
        outstanding_principal = Decimal('0')
        for active_loan in Loan.objects.filter(status__in=['approved', 'repaid']):
            principal_repaid = min(active_loan.amount_repaid, active_loan.amount)
            outstanding_principal += max(active_loan.amount - principal_repaid, Decimal('0'))

        available_cash = contribution_total - outstanding_principal
        if loan.amount > available_cash:
            return Response(
                {'detail': f'Insufficient contribution pool balance. Available: ${available_cash:.2f}'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        loan.status = 'approved'
        loan.approval_date = date.today()

        # ── Due date calculation ─────────────────────────────────────────────
        # Due date is set from today (approval date) + duration period.
        # After this date, any repayment will trigger the late penalty calculation.
        duration = (loan.duration or 'monthly')
        if duration == 'daily':
            loan.due_date = date.today() + timedelta(days=1)
        elif duration == 'weekly':
            loan.due_date = date.today() + timedelta(weeks=1)
        elif duration == 'bi-weekly':
            loan.due_date = date.today() + timedelta(weeks=2)
        else:
            # monthly default: approximate with 30 days
            loan.due_date = date.today() + timedelta(days=30)
        loan.save()
        # Deep-link push: 'data' tells the mobile app to navigate to the repay screen
        _notify(member=loan.member, title='Loan Approved', message=f'Your loan of ${loan.amount} has been approved! Repayment due by {loan.due_date}.', ntype='loan', data={'screen': 'repay', 'loanId': str(loan.id)})
        return Response({'message': 'Loan approved successfully.'})

class LoanRejectView(APIView):
    def post(self, request, pk):
        try:
            loan = Loan.objects.get(pk=pk)
        except Loan.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)
        loan.status = 'rejected'
        loan.save()
        _notify(member=loan.member, title='Loan Rejected', message=f'Your loan request of ${loan.amount} has been rejected.', ntype='loan')
        return Response({'message': 'Loan rejected.'})

class LoanRepayView(APIView):
    def post(self, request, pk):
        try:
            loan = Loan.objects.get(pk=pk)
        except Loan.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)

        amount = Decimal(str(request.data.get('amount', 0)))
        if amount <= 0:
            return Response({'detail': 'Repayment amount must be greater than 0.'}, status=status.HTTP_400_BAD_REQUEST)

        group = loan.group or get_default_group()
        principal = Decimal(str(loan.amount))

        # Base interest is the standard fee agreed at approval time
        base_interest_due = principal * Decimal(str(loan.interest_rate or Decimal('0'))) / Decimal('100')

        # Late penalty only applies when today is past the loan's due date
        late_penalty_due = Decimal('0')
        today = date.today()
        if loan.due_date and today > loan.due_date:
            # Penalty is a flat percentage of the original principal, not of outstanding balance
            late_penalty_due = principal * Decimal(str(group.late_penalty_rate or Decimal('0'))) / Decimal('100')

        # Recompute total_repayable to include any new late penalty that wasn't in original amount
        computed_total_repayable = principal + base_interest_due + late_penalty_due
        if Decimal(str(loan.total_repayable)) != computed_total_repayable:
            # Update the loan record so future repayment checks use the correct total
            loan.total_repayable = computed_total_repayable

        # ── Interest allocation logic ────────────────────────────────────────
        # Interest must be paid before principal.
        # We track interest_portion per payment so get_realized_interest_total()
        # and investment pool calculations are accurate.
        total_interest_due = base_interest_due + late_penalty_due
        interest_paid = loan.repayments.aggregate(total=models.Sum('interest_portion'))['total'] or Decimal('0')
        remaining_interest = max(total_interest_due - interest_paid, Decimal('0'))

        # This payment covers interest first, then the rest goes to principal
        interest_portion = min(amount, remaining_interest)

        # Persist the individual repayment event
        LoanRepayment.objects.create(loan=loan, amount=amount, interest_portion=interest_portion)

        # Accumulate repayment against the loan total
        loan.amount_repaid = Decimal(str(loan.amount_repaid)) + amount
        if loan.amount_repaid >= loan.total_repayable:
            # Loan is fully settled — mark repaid so it no longer affects outstanding calculations
            loan.status = 'repaid'
        loan.save()

        # Trigger auto-retrain when loan is fully repaid (new labelled outcome available)
        if loan.status == 'repaid':
            try:
                ml_models.maybe_schedule_retrain()
            except Exception:
                pass  # Never let retrain failure affect the repayment response

        # Notify user if penalty was applied
        if late_penalty_due > 0:
            _notify(
                member=loan.member,
                title='Late Payment Penalty Applied',
                message=f'An overdue penalty of ${late_penalty_due:.2f} was applied to your loan for missing the due date. This has been added to your outstanding balance.',
                ntype='loan',
            )

        _notify(member=loan.member, title='Repayment Received', message=f'Your loan repayment of ${amount} has been received.', ntype='loan')

        # Notify if loan is now fully repaid
        if loan.status == 'repaid':
            _notify(
                member=loan.member,
                title='Loan Fully Repaid 🎉',
                message=f'Congratulations! Your loan of ${loan.amount:,.2f} has been fully repaid. Thank you!',
                ntype='loan',
            )

        return Response({'message': 'Repayment recorded.'})

class LoanRepaymentListView(generics.ListAPIView):
    serializer_class = LoanRepaymentSerializer

    def get_queryset(self):
        return LoanRepayment.objects.select_related('loan').all().order_by('-repayment_date', '-id')

class InvestmentListCreateView(generics.ListCreateAPIView):
    serializer_class = InvestmentRecordSerializer
    def get_queryset(self):
        return InvestmentRecord.objects.all().order_by('-entered_date', '-id')

    def perform_create(self, serializer):
        # ── Investment pool liquidity guard ──────────────────────────────────
        # Only realized interest (from repaid loans) is available for investment.
        # Subtract capital already committed to active projects so we never over-commit.
        # Formula: available = realized_interest - active_capital
        group = get_default_group()
        interest_collected = get_realized_interest_total()
        allocated_capital = InvestmentRecord.objects.aggregate(total=models.Sum('budgeted_capital'))['total'] or Decimal('0')
        available_investment_pool = interest_collected - allocated_capital
        if serializer.validated_data['budgeted_capital'] > available_investment_pool:
            raise permissions.PermissionDenied(
                f'Budgeted capital exceeds investment pool. Available: ${available_investment_pool:.2f}'
            )
        # Default start_date to today if not provided in the request
        if 'start_date' not in serializer.validated_data:
            serializer.validated_data['start_date'] = date.today()
        serializer.save(group=group, entered_by=self.request.user)

class InvestmentCompleteView(APIView):
    def post(self, request, pk):
        try:
            investment = InvestmentRecord.objects.get(pk=pk)
        except InvestmentRecord.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)

        serializer = InvestmentCompleteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        actual_revenue = serializer.validated_data['actual_revenue']
        actual_expenses = serializer.validated_data['actual_expenses']
        completion_notes = serializer.validated_data.get('completion_notes', '')

        investment.status = 'complete'
        investment.actual_revenue = actual_revenue
        investment.actual_expenses = actual_expenses
        investment.actual_profit = actual_revenue - actual_expenses
        investment.completed_date = date.today()
        if completion_notes:
            investment.notes = completion_notes
        investment.save()

        serializer = InvestmentRecordSerializer(investment)
        return Response(serializer.data)

class ChatMessageListCreateView(generics.ListCreateAPIView):
    serializer_class = GroupChatMessageSerializer
    def get_queryset(self):
        group = get_default_group()
        return GroupChatMessage.objects.filter(group=group).order_by('-created_at', '-id')

    def perform_create(self, serializer):
        group = get_default_group()
        serializer.save(sender=self.request.user, group=group)

class NotificationListView(generics.ListAPIView):
    serializer_class = NotificationSerializer
    def get_queryset(self): return Notification.objects.filter(member=self.request.user).order_by('-created_at', '-id')

class MarkNotificationReadView(APIView):
    def post(self, request, pk):
        try:
            notif = Notification.objects.get(pk=pk, member=request.user)
            notif.is_read = True
            notif.save()
            return Response({'message': 'Notification marked as read.'})
        except Notification.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)

class ProceedsCalculationView(APIView):
    """Calculate available proceeds and per-member shares for distribution."""
    def get(self, request):
        if request.user.role != 'admin':
            return Response({'detail': 'Only admins can view proceeds calculations.'}, status=status.HTTP_403_FORBIDDEN)

        # Cycle anchors to the most recent distribution so each run uses fresh cycle data.
        cycle_anchor_date = _latest_distribution_date()
        cycle_pools = _calculate_cycle_pools(cycle_anchor_date)
        contribution_total = cycle_pools['contribution_total']
        investment_pool_available = cycle_pools['investment_pool_available']
        
        # Money at hand = contribution pool minus principal currently loaned out
        outstanding_principal = Decimal('0')
        for active_loan in Loan.objects.filter(status__in=['approved', 'repaid']):
            principal_repaid = min(active_loan.amount_repaid, active_loan.amount)
            outstanding_principal += max(active_loan.amount - principal_repaid, Decimal('0'))

        money_at_hand = contribution_total - outstanding_principal

        # Total proceeds = money at hand + investment pool
        total_proceeds = money_at_hand + investment_pool_available
        
        # Count active (non-suspended) participants
        active_members = User.objects.filter(status='active').count()
        
        if active_members == 0:
            return Response({
                'contribution_total': float(contribution_total),
                'money_at_hand': float(money_at_hand),
                'investment_pool_available': float(investment_pool_available),
                'total_proceeds': float(total_proceeds),
                'active_members': 0,
                'share_per_member': 0,
                'member_shares': []
            })
        
        share_per_member = total_proceeds / Decimal(str(active_members))
        
        # Calculate each member's net share
        member_shares = []
        for member in User.objects.filter(status='active').order_by('id'):
            # Get outstanding loan balance
            outstanding_loans = Loan.objects.filter(
                member=member,
                status__in=['approved', 'repaid']
            )
            outstanding_balance = Decimal('0')
            for loan in outstanding_loans:
                principal_repaid = min(loan.amount_repaid, loan.amount)
                outstanding_balance += max(loan.amount - principal_repaid, Decimal('0'))
            
            # Loan repaid from share
            loan_repaid = min(share_per_member, outstanding_balance)
            net_received = share_per_member - loan_repaid
            
            member_shares.append({
                'member_id': member.id,
                'member_name': member.get_full_name() or member.username,
                'share_amount': float(share_per_member),
                'outstanding_loan': float(outstanding_balance),
                'loan_repaid_from_share': float(loan_repaid),
                'net_received': float(net_received)
            })
        
        return Response({
            'contribution_total': float(contribution_total),
            'money_at_hand': float(money_at_hand),
            'investment_pool_available': float(investment_pool_available),
            'total_proceeds': float(total_proceeds),
            'active_members': active_members,
            'share_per_member': float(share_per_member),
            'member_shares': member_shares
        })

class DistributeSharesView(APIView):
    """Distribute proceeds equally to all active members, auto-repaying loans."""
    def post(self, request):
        if request.user.role != 'admin':
            return Response({'detail': 'Only admins can distribute shares.'}, status=status.HTTP_403_FORBIDDEN)

        group = get_default_group()

        # Calculate total proceeds for current cycle only (after latest distribution).
        cycle_anchor_date = _latest_distribution_date()
        cycle_pools = _calculate_cycle_pools(cycle_anchor_date)
        contribution_total = cycle_pools['contribution_total']
        investment_pool_available = cycle_pools['investment_pool_available']
        outstanding_principal = Decimal('0')
        for active_loan in Loan.objects.filter(status__in=['approved', 'repaid']):
            principal_repaid = min(active_loan.amount_repaid, active_loan.amount)
            outstanding_principal += max(active_loan.amount - principal_repaid, Decimal('0'))

        money_at_hand = contribution_total - outstanding_principal
        total_proceeds = money_at_hand + investment_pool_available
        
        # Count active participants
        active_members = User.objects.filter(status='active')
        member_count = active_members.count()
        
        if member_count == 0:
            return Response({'detail': 'No active members to distribute shares to.'}, status=status.HTTP_400_BAD_REQUEST)
        
        share_per_member = total_proceeds / Decimal(str(member_count))
        distributions = []
        
        for member in active_members:
            # Get outstanding loan balance
            outstanding_loans = Loan.objects.filter(
                member=member,
                status__in=['approved', 'repaid']
            )
            outstanding_balance = Decimal('0')
            for loan in outstanding_loans:
                principal_repaid = min(loan.amount_repaid, loan.amount)
                outstanding_balance += max(loan.amount - principal_repaid, Decimal('0'))
            
            # Calculate repayment from share
            loan_repaid = min(share_per_member, outstanding_balance)
            net_received = share_per_member - loan_repaid
            loan_repaid_original = loan_repaid
            
            # Persist immutable distribution row before loan repayment side-effects.
            share_dist = ShareDistribution.objects.create(
                member=member,
                group=group,
                share_amount=share_per_member,
                loan_repaid_from_share=loan_repaid,
                net_received=net_received
            )
            
            # Auto-repay principal balances using the member's distribution portion.
            if loan_repaid > 0:
                for loan in outstanding_loans:
                    if loan_repaid <= 0:
                        break
                    principal_repaid = min(loan.amount_repaid, loan.amount)
                    principal_outstanding = max(loan.amount - principal_repaid, Decimal('0'))
                    
                    if principal_outstanding > 0:
                        repay_amount = min(loan_repaid, principal_outstanding)
                        LoanRepayment.objects.create(
                            loan=loan,
                            amount=repay_amount,
                            interest_portion=Decimal('0')
                        )
                        loan.amount_repaid = Decimal(str(loan.amount_repaid)) + repay_amount
                        if loan.amount_repaid >= loan.total_repayable:
                            loan.status = 'repaid'
                        loan.save()
                        loan_repaid -= repay_amount
            
            # Create notification
            if loan_repaid_original > 0:
                _notify(
                    member=member,
                    title='Share Distribution',
                    message=f'You have received a share of ${net_received:.2f}. Loan repayment: ${loan_repaid_original:.2f}.',
                    ntype='general',
                )
            else:
                _notify(
                    member=member,
                    title='Share Distribution',
                    message=f'You have received a share of ${net_received:.2f}.',
                    ntype='general',
                )
            
            distributions.append(ShareDistributionSerializer(share_dist).data)
        
        return Response({
            'message': 'Shares distributed successfully.',
            'distributions': distributions,
            'summary_download_url': '/api/proceeds/summary/pdf/'
        })

class ShareDistributionListView(generics.ListAPIView):
    serializer_class = ShareDistributionSerializer
    
    def get_queryset(self):
        return ShareDistribution.objects.all().order_by('-distributed_date', '-id')


class HealthCheckView(APIView):
    """Public liveness probe used by Render, uptime monitors, and the mobile app."""
    permission_classes = [permissions.AllowAny]

    def get(self, request):
        try:
            # Confirm DB is reachable with a minimal query.
            User.objects.values('id').first()
            db_ok = True
        except Exception:
            db_ok = False
        payload = {
            'status': 'ok' if db_ok else 'degraded',
            'db': 'ok' if db_ok else 'error',
            'timestamp': timezone.now().isoformat(),
        }
        http_status = status.HTTP_200_OK if db_ok else status.HTTP_503_SERVICE_UNAVAILABLE
        return Response(payload, status=http_status)


class ChangePasswordView(APIView):
    """Authenticated users can change their own password."""
    permission_classes = [permissions.IsAuthenticated]
    # Keyed per user ID (not IP) so shared-IP environments don't affect other users.
    throttle_classes = [ChangePasswordRateThrottle]

    def post(self, request):
        current_password = (request.data.get('current_password') or '').strip()
        new_password     = (request.data.get('new_password') or '').strip()

        if not current_password or not new_password:
            return Response(
                {'detail': 'Both current_password and new_password are required.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if len(new_password) < 8:
            return Response(
                {'detail': 'New password must be at least 8 characters.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not request.user.check_password(current_password):
            return Response(
                {'detail': 'Current password is incorrect.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if current_password == new_password:
            return Response(
                {'detail': 'New password must be different from your current password.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        request.user.set_password(new_password)
        request.user.save(update_fields=['password'])

        _notify(
            member=request.user,
            title='Password Changed',
            message='Your account password was changed successfully. If this was not you, contact your admin immediately.',
            ntype='general',
        )

        return Response({'message': 'Password changed successfully.'})


def _money(value):
    return f"${Decimal(value or 0):,.2f}"


def _latest_distribution_date():
    latest = ShareDistribution.objects.order_by('-distributed_date', '-id').first()
    return latest.distributed_date if latest else None


def _calculate_cycle_pools(cycle_anchor_date=None):
    # Build current-cycle totals, optionally scoped to activity after the last distribution.
    contributions_qs = Contribution.objects.filter(status='completed')
    repayments_qs = LoanRepayment.objects.filter(loan__status='repaid')
    active_investments_qs = InvestmentRecord.objects.filter(status='active')
    completed_investments_qs = InvestmentRecord.objects.filter(status='complete')

    if cycle_anchor_date:
        contributions_qs = contributions_qs.filter(payment_date__gt=cycle_anchor_date)
        repayments_qs = repayments_qs.filter(repayment_date__gt=cycle_anchor_date)
        active_investments_qs = active_investments_qs.filter(entered_date__gt=cycle_anchor_date)
        completed_investments_qs = completed_investments_qs.filter(completed_date__gt=cycle_anchor_date)

    contribution_total = contributions_qs.aggregate(total=models.Sum('amount'))['total'] or Decimal('0')
    interest_collected = repayments_qs.aggregate(total=models.Sum('interest_portion'))['total'] or Decimal('0')
    active_investment_capital = active_investments_qs.aggregate(total=models.Sum('budgeted_capital'))['total'] or Decimal('0')
    completed_investment_profit = completed_investments_qs.aggregate(total=models.Sum('actual_profit'))['total'] or Decimal('0')
    investment_pool_available = interest_collected - active_investment_capital + completed_investment_profit

    return {
        'contribution_total': contribution_total,
        'investment_pool_available': investment_pool_available,
    }


class ProceedsCycleSummaryPdfView(APIView):
    """Download PDF summary for the latest proceeds distribution cycle."""

    def get(self, request):
        if request.user.role != 'admin':
            return Response({'detail': 'Only admins can download cycle summary.'}, status=status.HTTP_403_FORBIDDEN)

        # Report is generated for the latest closed distribution cycle.
        latest_distribution = ShareDistribution.objects.order_by('-distributed_date', '-id').first()
        if not latest_distribution:
            return Response({'detail': 'No share distribution found to summarize.'}, status=status.HTTP_400_BAD_REQUEST)

        cycle_end = latest_distribution.distributed_date
        previous_distribution = ShareDistribution.objects.filter(distributed_date__lt=cycle_end).order_by('-distributed_date', '-id').first()
        first_contribution = Contribution.objects.order_by('payment_date', 'id').first()
        if previous_distribution:
            cycle_start = previous_distribution.distributed_date + timedelta(days=1)
        else:
            cycle_start = first_contribution.payment_date if first_contribution else get_default_group().created_at.date()

        group = get_default_group()

        contributions_qs = Contribution.objects.filter(payment_date__gte=cycle_start, payment_date__lte=cycle_end, status='completed')
        loans_qs = Loan.objects.filter(request_date__gte=cycle_start, request_date__lte=cycle_end)
        repayments_qs = LoanRepayment.objects.filter(repayment_date__gte=cycle_start, repayment_date__lte=cycle_end)
        investments_qs = InvestmentRecord.objects.filter(entered_date__gte=cycle_start, entered_date__lte=cycle_end)
        latest_cycle_distributions = ShareDistribution.objects.filter(distributed_date=cycle_end)

        contribution_total = contributions_qs.aggregate(total=models.Sum('amount'))['total'] or Decimal('0')
        interest_collected = repayments_qs.aggregate(total=models.Sum('interest_portion'))['total'] or Decimal('0')
        active_investment_capital = investments_qs.filter(status='active').aggregate(total=models.Sum('budgeted_capital'))['total'] or Decimal('0')
        completed_investment_profit = investments_qs.filter(status='complete').aggregate(total=models.Sum('actual_profit'))['total'] or Decimal('0')
        investment_pool_available = interest_collected - active_investment_capital + completed_investment_profit

        outstanding_principal = Decimal('0')
        for active_loan in Loan.objects.filter(status__in=['approved', 'repaid']):
            principal_repaid = min(active_loan.amount_repaid, active_loan.amount)
            outstanding_principal += max(active_loan.amount - principal_repaid, Decimal('0'))
        money_at_hand = contribution_total - outstanding_principal

        active_members_qs = User.objects.filter(status='active').order_by('id')
        active_members_count = active_members_qs.count()
        total_proceeds = money_at_hand + investment_pool_available
        share_per_member = (total_proceeds / Decimal(str(active_members_count))) if active_members_count else Decimal('0')

        suspensions = Notification.objects.filter(
            notification_type='admin',
            title__icontains='Account Suspended',
            created_at__date__lte=cycle_end,
        ).order_by('created_at')
        suspension_dates = {}
        for event in suspensions:
            suspension_dates[str(event.member_id)] = event.created_at.date().isoformat()

        total_loans_requested = loans_qs.aggregate(total=models.Sum('amount'))['total'] or Decimal('0')
        total_repaid = repayments_qs.aggregate(total=models.Sum('amount'))['total'] or Decimal('0')

        buffer = BytesIO()
        doc = SimpleDocTemplate(
            buffer,
            pagesize=A4,
            leftMargin=14 * mm,
            rightMargin=14 * mm,
            topMargin=12 * mm,
            bottomMargin=12 * mm,
            title=f"{group.name} Cycle Summary {cycle_start} to {cycle_end}",
        )
        styles = getSampleStyleSheet()
        title_style = ParagraphStyle(
            'CycleTitle',
            parent=styles['Heading1'],
            fontSize=18,
            leading=22,
            textColor=colors.HexColor('#0F172A'),
            spaceAfter=4,
        )
        subtitle_style = ParagraphStyle(
            'CycleSubtitle',
            parent=styles['Normal'],
            fontSize=10,
            leading=13,
            textColor=colors.HexColor('#475569'),
            spaceAfter=10,
        )
        section_style = ParagraphStyle(
            'SectionHeader',
            parent=styles['Heading3'],
            fontSize=11,
            leading=14,
            textColor=colors.HexColor('#111827'),
            spaceBefore=8,
            spaceAfter=6,
        )
        body_style = ParagraphStyle(
            'Body',
            parent=styles['Normal'],
            fontSize=9,
            leading=12,
            textColor=colors.HexColor('#111827'),
        )

        def styled_table(rows, col_widths=None):
            table = Table(rows, colWidths=col_widths, repeatRows=1)
            table.setStyle(TableStyle([
                ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#E2E8F0')),
                ('TEXTCOLOR', (0, 0), (-1, 0), colors.HexColor('#0F172A')),
                ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
                ('FONTSIZE', (0, 0), (-1, 0), 9),
                ('ALIGN', (0, 0), (-1, 0), 'LEFT'),
                ('GRID', (0, 0), (-1, -1), 0.35, colors.HexColor('#CBD5E1')),
                ('FONTSIZE', (0, 1), (-1, -1), 8.5),
                ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F8FAFC')]),
                ('TOPPADDING', (0, 0), (-1, -1), 4),
                ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
                ('LEFTPADDING', (0, 0), (-1, -1), 5),
                ('RIGHTPADDING', (0, 0), (-1, -1), 5),
            ]))
            return table

        content_width = A4[0] - doc.leftMargin - doc.rightMargin
        story = [
            Paragraph(f"{group.name} - Proceeds Cycle Summary", title_style),
            Paragraph(
                f"Period: {cycle_start} to {cycle_end}<br/>Generated: {timezone.now().strftime('%Y-%m-%d %H:%M')}",
                subtitle_style,
            ),
            styled_table([
                ['Contribution Amount', 'Contribution Cycle', 'Interest Rate'],
                [_money(group.contribution_amount), str(group.contribution_cycle).title(), f"{group.interest_rate}%"],
            ], [content_width * 0.34, content_width * 0.33, content_width * 0.33]),
            Spacer(1, 6),
            Paragraph('Members', section_style),
        ]

        member_rows = [['Name', 'Role', 'Status', 'Suspended On']]
        for member in User.objects.order_by('id'):
            member_rows.append([
                member.get_full_name() or member.username,
                str(member.role).title(),
                str(member.status).title(),
                suspension_dates.get(str(member.id), '-') if member.status == 'suspended' else '-',
            ])
        story.append(styled_table(member_rows, [content_width * 0.36, content_width * 0.18, content_width * 0.18, content_width * 0.28]))

        story.extend([
            Spacer(1, 8),
            Paragraph('Cycle Financial Summary', section_style),
            styled_table([
                ['Metric', 'Value'],
                ['Contribution Records', str(contributions_qs.count())],
                ['Total Contributions', _money(contribution_total)],
                ['Loans Requested', f"{loans_qs.count()} ({_money(total_loans_requested)})"],
                ['Repayments Recorded', f"{repayments_qs.count()} ({_money(total_repaid)})"],
                ['Interest Collected', _money(interest_collected)],
                ['Money at Hand', _money(money_at_hand)],
                ['Investment Pool', _money(investment_pool_available)],
                ['Total Proceeds', _money(total_proceeds)],
                ['Active Members', str(active_members_count)],
                ['Individual Share', _money(share_per_member)],
            ], [content_width * 0.52, content_width * 0.48]),
        ])

        investment_rows = [['Project', 'Status', 'Budget', 'Est. Profit', 'Actual Profit']]
        investments = list(investments_qs.order_by('entered_date', 'id'))
        if investments:
            for inv in investments:
                investment_rows.append([
                    inv.project_name,
                    str(inv.status).title(),
                    _money(inv.budgeted_capital),
                    _money(inv.estimated_profit),
                    _money(inv.actual_profit) if inv.status == 'complete' else '-',
                ])
        else:
            investment_rows.append(['No investment records in this cycle', '-', '-', '-', '-'])

        story.extend([
            Spacer(1, 8),
            Paragraph('Investments', section_style),
            styled_table(investment_rows, [content_width * 0.30, content_width * 0.14, content_width * 0.18, content_width * 0.18, content_width * 0.20]),
            Spacer(1, 8),
            Paragraph('Latest Distribution Breakdown', section_style),
        ])

        distribution_rows = [['Member', 'Share Amount', 'Loan Repaid', 'Net Received']]
        for dist in latest_cycle_distributions.order_by('id'):
            distribution_rows.append([
                dist.member.get_full_name() or dist.member.username,
                _money(dist.share_amount),
                _money(dist.loan_repaid_from_share),
                _money(dist.net_received),
            ])
        if len(distribution_rows) == 1:
            distribution_rows.append(['No distribution rows found', '-', '-', '-'])

        story.extend([
            styled_table(distribution_rows, [content_width * 0.40, content_width * 0.20, content_width * 0.20, content_width * 0.20]),
            Spacer(1, 6),
            Paragraph(f"Distribution Date: {cycle_end}", body_style),
            Paragraph(
                'Formula: (Money at Hand + Investment Pool) / Active Members = Individual Share',
                body_style,
            ),
        ])

        doc.build(story)
        buffer.seek(0)

        response = HttpResponse(buffer.getvalue(), content_type='application/pdf')
        response['Content-Disposition'] = f'attachment; filename="cycle_summary_{cycle_start}_to_{cycle_end}.pdf"'
        return response


class AdminInsightsView(APIView):
    """Comprehensive admin dashboard insights aggregating group health, risks, and recommendations."""
    
    def get(self, request):
        if request.user.role != 'admin':
            return Response({'detail': 'Only admins can view insights.'}, status=status.HTTP_403_FORBIDDEN)
        try:
            group = get_default_group()
            today = date.today()
            
            # 1. Calculate group health score — single pass, cache profiles by member id
            members = User.objects.filter(status='active')
            member_scores = []
            member_profiles = []
            at_risk_members = []
            repayment_delay_forecasts = []
            cached_member_profiles = {}  # member.id -> profile dict (avoid double computation)
            
            for member in members:
                profile = _calculate_member_credit_profile(member, group)
                cached_member_profiles[member.id] = profile
                member_scores.append(profile['score'])

                trend_data = ml_models.calculate_member_score_trend(member.id)
                member_profiles.append({
                    'member_id': profile['memberId'],
                    'member_name': profile['memberName'],
                    'latest_score': profile['score'],
                    'average_score': profile['score'],
                    'contribution_completion_rate': profile['contributionHistoryScore'],
                    'contribution_late_rate': max(0, 100 - profile['paymentTimelinessScore']),
                    'average_delay': max(0, (100 - profile['paymentTimelinessScore']) / 4),
                    'loan_default_rate': max(0, 100 - profile['currentLoanStatusScore']),
                    'loan_repayment_rate': profile['paymentTimelinessScore'],
                    'average_loan_amount': float(profile['maxBorrowableAmount']),
                    'score_trend': trend_data['trend_30d'] or 0,
                })

                if profile['riskLevel'] in ['MEDIUM', 'HIGH']:
                    at_risk_members.append({
                        'memberId': profile['memberId'],
                        'memberName': profile['memberName'],
                        'creditScore': profile['score'],
                        'riskLevel': profile['riskLevel'],
                        'reasons': profile['reasons'],
                        'trend': trend_data['trend_30d'],
                        'trendDirection': trend_data['trend_direction'],
                        'trendVelocity': trend_data['trend_velocity'],
                    })

            member_segments = ml_models.segment_member_profiles(member_profiles)
            
            group_health_score = round(sum(member_scores) / len(member_scores)) if member_scores else 0
            
            # 2. Calculate month-over-month comparison for overdue loans
            thirty_days_ago = today - timedelta(days=30)
            overdue_loans_30d = Loan.objects.filter(
                due_date__lt=today,
                due_date__gte=thirty_days_ago,
                status__in=['approved', 'repaid']
            ).exclude(amount_repaid__gte=models.F('total_repayable')).count()
            
            overdue_loans_60d = Loan.objects.filter(
                due_date__lt=thirty_days_ago,
                status__in=['approved', 'repaid']
            ).exclude(amount_repaid__gte=models.F('total_repayable')).count()
            
            overdue_change = overdue_loans_30d - overdue_loans_60d
            overdue_direction = 'increasing' if overdue_change > 0 else 'decreasing' if overdue_change < 0 else 'stable'
            
            # 3. Get predicted defaults for all active loans — single pass, cache by loan id
            active_loans = Loan.objects.filter(status='approved').select_related('member')
            predicted_defaults = []
            cached_loan_predictions = {}  # loan.id -> pred dict (avoid double computation)
            
            for loan in active_loans:
                pred = _calculate_default_prediction(loan)
                cached_loan_predictions[loan.id] = (loan, pred)
                if pred['probability'] >= 50:
                    predicted_defaults.append({
                        'loanId': pred['loanId'],
                        'memberId': pred['memberId'],
                        'memberName': pred['memberName'],
                        'probability': pred['probability'],
                        'confidence_lower': pred['confidence_lower'],
                        'confidence_upper': pred['confidence_upper'],
                        'riskLevel': pred['riskLevel'],
                        'reasons': pred['reasons'],
                        'reasonBreakdown': pred['reasonBreakdown'],
                        'mlMethod': pred['mlMethod'],
                    })

                delay_prediction = ml_models.predict_repayment_delay(
                    loan_amount=float(loan.amount),
                    duration_days=30 if loan.duration == 'monthly' else 14 if loan.duration == 'bi-weekly' else 7,
                    member_credit_score=pred['creditScore'],
                    interest_rate=float(loan.interest_rate),
                    late_penalty_rate=float(group.late_penalty_rate or 0),
                    total_repayable=float(loan.total_repayable),
                    cycle=1,
                    actually_defaulted=1 if pred['riskLevel'] in ['HIGH', 'CRITICAL'] else 0,
                )
                if delay_prediction['predicted_days_late'] > 0:
                    repayment_delay_forecasts.append({
                        'loanId': pred['loanId'],
                        'memberId': pred['memberId'],
                        'memberName': pred['memberName'],
                        'predictedDaysLate': delay_prediction['predicted_days_late'],
                        'delayCategory': delay_prediction['delay_category'],
                        'confidenceLower': delay_prediction['confidence_lower'],
                        'confidenceUpper': delay_prediction['confidence_upper'],
                        'method': delay_prediction['method'],
                        'reasons': delay_prediction['reasons'],
                    })
            
            # 4. Calculate liquidity status
            contributions_qs = Contribution.objects.filter(status='completed')
            contribution_total = contributions_qs.aggregate(total=models.Sum('amount'))['total'] or Decimal('0')
            
            repayments_qs = LoanRepayment.objects.all()
            interest_collected = repayments_qs.aggregate(total=models.Sum('interest_portion'))['total'] or Decimal('0')
            
            active_investment_capital = InvestmentRecord.objects.filter(status='active').aggregate(total=models.Sum('budgeted_capital'))['total'] or Decimal('0')
            completed_investment_profit = InvestmentRecord.objects.filter(status='complete').aggregate(total=models.Sum('actual_profit'))['total'] or Decimal('0')
            investment_pool = interest_collected - active_investment_capital + completed_investment_profit
            
            outstanding_principal = Decimal('0')
            for loan in Loan.objects.filter(status__in=['approved', 'repaid']):
                principal_repaid = min(Decimal(str(loan.amount_repaid)), Decimal(str(loan.amount)))
                outstanding_principal += max(Decimal(str(loan.amount)) - principal_repaid, Decimal('0'))
            
            cash_on_hand = contribution_total - outstanding_principal
            projected_inflow_7d = Decimal('0')
            
            # Project repayments due in next 7 days
            for loan in Loan.objects.filter(due_date__gte=today, due_date__lte=today + timedelta(days=7)):
                outstanding = max(Decimal(str(loan.total_repayable)) - Decimal(str(loan.amount_repaid)), Decimal('0'))
                projected_inflow_7d += outstanding
            
            liquidity_months_buffer = float(cash_on_hand / (outstanding_principal / 12)) if outstanding_principal > 0 else 999
            liquidity_status_text = 'healthy' if liquidity_months_buffer > 3 else 'warning' if liquidity_months_buffer > 1 else 'critical'
            
            # 5. Identify action items
            loans_pending_approval = Loan.objects.filter(status='pending').count()
            loans_overdue = Loan.objects.filter(
                due_date__lt=today,
                status__in=['approved', 'repaid']
            ).exclude(amount_repaid__gte=models.F('total_repayable')).count()
            
            # Use cached profiles — avoids recalculating credit scores a second time
            members_to_contact = [
                {'memberId': p['memberId'], 'memberName': p['memberName'], 'reason': 'High credit risk'}
                for p in cached_member_profiles.values()
                if p['riskLevel'] == 'HIGH'
            ]
            
            # 6. Portfolio overview
            active_members_count = members.count()
            total_members = User.objects.filter(status__in=['active', 'pending', 'suspended']).count()
            approved_loans_count = Loan.objects.filter(status='approved').count()
            completed_loans_count = Loan.objects.filter(status='repaid').count()
            
            total_loaned = Loan.objects.filter(status__in=['approved', 'repaid']).aggregate(total=models.Sum('amount'))['total'] or Decimal('0')
            total_repaid = LoanRepayment.objects.aggregate(total=models.Sum('amount'))['total'] or Decimal('0')
            
            total_investments = InvestmentRecord.objects.filter(status='complete').count()
            total_investment_profit = InvestmentRecord.objects.filter(status='complete').aggregate(total=models.Sum('actual_profit'))['total'] or Decimal('0')
            
            # 7. Risk distribution across members
            low_risk = sum(1 for score in member_scores if score >= 80)
            medium_risk = sum(1 for score in member_scores if 60 <= score < 80)
            high_risk = sum(1 for score in member_scores if score < 60)
            
            # 8. Trend summary (last 30 days)
            late_contributions_30d = Contribution.objects.filter(
                payment_date__gte=thirty_days_ago,
                payment_date__lte=today,
                status='pending'
            ).count()
            
            completed_contributions_30d = Contribution.objects.filter(
                payment_date__gte=thirty_days_ago,
                payment_date__lte=today,
                status='completed'
            ).count()
            
            loans_approved_30d = Loan.objects.filter(
                approval_date__gte=thirty_days_ago,
                approval_date__lte=today,
                status__in=['approved', 'repaid']
            ).count()
            
            # 9. Forecast summary (next 30 days)
            expected_repayments_7d = repayments_qs.filter(
                repayment_date__gte=today,
                repayment_date__lte=today + timedelta(days=7)
            ).aggregate(total=models.Sum('amount'))['total'] or Decimal('0')
            
            expected_repayments_30d = repayments_qs.filter(
                repayment_date__gte=today,
                repayment_date__lte=today + timedelta(days=30)
            ).aggregate(total=models.Sum('amount'))['total'] or Decimal('0')

            cashflow_forecast = ml_models.forecast_cashflow()
            
            # 10. Loan alerts — reuse cached predictions, no second computation
            loan_alerts_dict = {}

            for loan_id, (loan, pred) in cached_loan_predictions.items():
                alert_key = str(loan.id)
                max_severity = 'info'
                messages = []
                
                # Check default risk
                if pred['probability'] >= 80:
                    max_severity = 'critical'
                    messages.append(f'Loan at critical default risk ({pred["probability"]}%)')
                elif pred['probability'] >= 60:
                    max_severity = 'warning'
                    messages.append(f'Loan at elevated default risk ({pred["probability"]}%)')
                
                # Check overdue status
                if loan.due_date and today > loan.due_date:
                    remaining = max(Decimal(str(loan.total_repayable)) - Decimal(str(loan.amount_repaid)), Decimal('0'))
                    if remaining > 0:
                        max_severity = 'critical'  # Overdue is always critical
                        messages.append(f'Loan is overdue (remaining: ${remaining:.2f})')
                
                # Only add alert if there are issues
                if messages:
                    loan_alerts_dict[alert_key] = {
                        'loanId': str(loan.id),
                        'memberId': str(loan.member.id),
                        'memberName': loan.member.get_full_name() or loan.member.username,
                        'amount': float(loan.amount),
                        'defaultProbability': pred['probability'],
                        'riskLevel': pred['riskLevel'],
                        'severity': max_severity,
                        'alertLevel': max_severity,
                        'message': ' | '.join(messages),
                    }
            
            # Convert dict back to list and sort by severity (critical first)
            loan_alerts = sorted(loan_alerts_dict.values(), key=lambda x: (x['severity'] != 'critical', x['memberName']))
            
            # 11. Recommendations
            recommendations = []
            
            if high_risk > 0:
                recommendations.append(f'Contact {high_risk} member(s) with high credit risk to assess repayment capacity.')
            
            if loans_overdue > 0:
                recommendations.append(f'{loans_overdue} loan(s) are overdue. Initiate collection procedures.')
            
            if loans_pending_approval > 0:
                recommendations.append(f'Review and act on {loans_pending_approval} pending loan request(s).')
            
            if liquidity_status_text == 'critical':
                recommendations.append('Liquidity is critically low. Consider reducing new loan approvals.')
            elif liquidity_status_text == 'warning':
                recommendations.append('Liquidity is below 2-month buffer. Monitor cash flow closely.')
            
            if overdue_direction == 'increasing':
                recommendations.append('Overdue loans are increasing. Strengthen collection and member communication.')
            
            if group_health_score < 60:
                recommendations.append('Group health score is declining. Review member credit profiles and enhance support.')
            
            insights = {
                'groupName': group.name,
                'generatedAt': today.isoformat(),
                'groupHealthScore': group_health_score,
                'monthComparison': {
                    'overdueLoansChange': overdue_change,
                    'overdueLoansDirection': overdue_direction,
                },
                'predictedDefaults': predicted_defaults,
                'repaymentDelayForecasts': sorted(repayment_delay_forecasts, key=lambda item: item['predictedDaysLate'], reverse=True)[:10],
                'liquidityStatus': {
                    'cashOnHand': float(cash_on_hand),
                    'projectedInflow7Days': float(projected_inflow_7d),
                    'liquidityMonthsBuffer': round(liquidity_months_buffer, 2),
                    'liquidityStatus': liquidity_status_text,
                },
                'actionItems': {
                    'membersToContact': len(members_to_contact),
                    'loansToApprove': loans_pending_approval,
                    'loansToCollect': loans_overdue,
                },
                'portfolio': {
                    'totalMembers': total_members,
                    'activeMembers': active_members_count,
                    'approvedLoans': approved_loans_count,
                    'completedLoans': completed_loans_count,
                    'totalLoaned': float(total_loaned),
                    'totalRepaid': float(total_repaid),
                    'totalInvestments': total_investments,
                    'totalInvestmentProfit': float(total_investment_profit),
                },
                'riskDistribution': {
                    'low': low_risk,
                    'medium': medium_risk,
                    'high': high_risk,
                },
                'trendSummary': {
                    'lateContributions30Days': late_contributions_30d,
                    'completedContributions30Days': completed_contributions_30d,
                    'loansApproved30Days': loans_approved_30d,
                },
                'forecastSummary': {
                    'expectedRepayments7Days': float(expected_repayments_7d),
                    'expectedRepayments30Days': float(expected_repayments_30d),
                },
                'atRiskMembers': at_risk_members[:10],  # Top 10
                'memberSegments': {
                    'segmentCounts': member_segments.get('segmentCounts', {}),
                    'members': member_segments.get('members', []),
                    'topMembers': member_segments.get('members', [])[:10],
                },
                'cashflowForecast': cashflow_forecast,
                'loanAlerts': loan_alerts[:15],  # Top 15
                'recommendations': recommendations,
            }
            
            return Response(insights)
        except Exception as exc:
            logger.exception('Admin insights failed')
            detail = f'Admin insights failed: {exc}' if settings.DEBUG else 'Admin insights failed.'
            return Response({'detail': detail}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class MemberStatementPdfView(APIView):
    """Generate a PDF account statement for the authenticated member."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        user = request.user
        contributions = Contribution.objects.filter(member=user).order_by('-payment_date', '-id')
        loans = Loan.objects.filter(member=user).order_by('-request_date', '-id')

        total_contributed = sum(c.amount for c in contributions if c.status == 'completed')
        total_borrowed = sum(l.amount for l in loans if l.status in ('approved', 'repaid'))
        total_repaid = sum(l.amount_repaid for l in loans)

        buffer = BytesIO()
        doc = SimpleDocTemplate(
            buffer,
            pagesize=A4,
            leftMargin=14 * mm,
            rightMargin=14 * mm,
            topMargin=12 * mm,
            bottomMargin=12 * mm,
            title=f"Mukando Statement – {user.get_full_name() or user.username}",
        )
        styles = getSampleStyleSheet()

        title_style = ParagraphStyle(
            'StmtTitle', parent=styles['Heading1'],
            fontSize=18, leading=22, textColor=colors.HexColor('#0F172A'), spaceAfter=4,
        )
        subtitle_style = ParagraphStyle(
            'StmtSubtitle', parent=styles['Normal'],
            fontSize=10, leading=13, textColor=colors.HexColor('#475569'), spaceAfter=10,
        )
        section_style = ParagraphStyle(
            'StmtSection', parent=styles['Heading3'],
            fontSize=11, leading=14, textColor=colors.HexColor('#111827'), spaceBefore=8, spaceAfter=6,
        )
        footer_style = ParagraphStyle(
            'StmtFooter', parent=styles['Normal'],
            fontSize=8, textColor=colors.HexColor('#94A3B8'),
        )

        def money(value):
            return f"${Decimal(value or 0):,.2f}"

        def styled_table(rows, col_widths=None):
            table = Table(rows, colWidths=col_widths, repeatRows=1)
            table.setStyle(TableStyle([
                ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#E2E8F0')),
                ('TEXTCOLOR', (0, 0), (-1, 0), colors.HexColor('#0F172A')),
                ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
                ('FONTSIZE', (0, 0), (-1, 0), 9),
                ('GRID', (0, 0), (-1, -1), 0.35, colors.HexColor('#CBD5E1')),
                ('FONTSIZE', (0, 1), (-1, -1), 8.5),
                ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F8FAFC')]),
                ('TOPPADDING', (0, 0), (-1, -1), 4),
                ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
                ('LEFTPADDING', (0, 0), (-1, -1), 5),
                ('RIGHTPADDING', (0, 0), (-1, -1), 5),
            ]))
            return table

        content_width = A4[0] - doc.leftMargin - doc.rightMargin
        full_name = user.get_full_name() or user.username

        story = [
            Paragraph("Mukando – Member Statement", title_style),
            Paragraph(
                f"<b>{full_name}</b> (@{user.username})<br/>"
                f"Phone: {user.phone or '—'} &nbsp;&nbsp; National ID: {user.national_id or '—'}<br/>"
                f"Member since: {user.date_joined_group}<br/>"
                f"Generated: {timezone.now().strftime('%Y-%m-%d %H:%M')}",
                subtitle_style,
            ),
            Paragraph('Summary', section_style),
            styled_table(
                [
                    ['Total Contributed', 'Total Borrowed', 'Total Repaid'],
                    [money(total_contributed), money(total_borrowed), money(total_repaid)],
                ],
                [content_width / 3, content_width / 3, content_width / 3],
            ),
            Spacer(1, 8),
        ]

        # ── Contributions ──────────────────────────────────────────────────
        contrib_rows = [['Date', 'Month', 'Amount', 'Status', 'Receipt #']]
        if contributions.exists():
            for c in contributions:
                contrib_rows.append([
                    str(c.payment_date),
                    c.month,
                    money(c.amount),
                    c.status.title(),
                    c.receipt_number,
                ])
        else:
            contrib_rows.append(['No contributions recorded', '', '', '', ''])

        story.extend([
            Paragraph('Contributions', section_style),
            styled_table(contrib_rows, [
                content_width * 0.16,
                content_width * 0.22,
                content_width * 0.15,
                content_width * 0.15,
                content_width * 0.32,
            ]),
            Spacer(1, 8),
        ])

        # ── Loans ──────────────────────────────────────────────────────────
        loan_rows = [['Date', 'Purpose', 'Amount', 'Total Repayable', 'Repaid', 'Status']]
        if loans.exists():
            for ln in loans:
                purpose = (ln.purpose[:28] + '…') if len(ln.purpose) > 28 else ln.purpose
                loan_rows.append([
                    str(ln.request_date),
                    purpose,
                    money(ln.amount),
                    money(ln.total_repayable),
                    money(ln.amount_repaid),
                    ln.status.title(),
                ])
        else:
            loan_rows.append(['No loans recorded', '', '', '', '', ''])

        story.extend([
            Paragraph('Loans', section_style),
            styled_table(loan_rows, [
                content_width * 0.13,
                content_width * 0.25,
                content_width * 0.13,
                content_width * 0.17,
                content_width * 0.13,
                content_width * 0.12,
            ]),
            Spacer(1, 10),
            Paragraph(
                'This statement is generated from the Mukando savings group system. '
                'For discrepancies, please contact your group administrator.',
                footer_style,
            ),
        ])

        doc.build(story)
        buffer.seek(0)

        safe_name = user.username.replace(' ', '_')
        response = HttpResponse(buffer.getvalue(), content_type='application/pdf')
        response['Content-Disposition'] = f'attachment; filename="mukando_statement_{safe_name}.pdf"'
        return response


class ContributionMonthlySummaryView(APIView):
    """Monthly contribution aggregation — admin only."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        if request.user.role != 'admin':
            return Response({'detail': 'Admin access required.'}, status=status.HTTP_403_FORBIDDEN)

        from django.db.models import Count, Sum, Min, Q as DQ

        total_active_members = User.objects.filter(role='member', status='active').count()

        rows = (
            Contribution.objects
            .values('month')
            .annotate(
                paid_count=Count('id', filter=DQ(status='completed')),
                pending_count=Count('id', filter=~DQ(status='completed')),
                total_amount=Sum('amount', filter=DQ(status='completed')),
                earliest_payment=Min('payment_date'),
            )
            .order_by('earliest_payment')
        )

        result = []
        for row in rows:
            paid = row['paid_count'] or 0
            compliance = round((paid / total_active_members * 100) if total_active_members > 0 else 0, 1)
            result.append({
                'month': row['month'],
                'paidCount': paid,
                'pendingCount': row['pending_count'] or 0,
                'totalMembers': total_active_members,
                'totalAmount': float(row['total_amount'] or 0),
                'complianceRate': compliance,
            })

        return Response(result)