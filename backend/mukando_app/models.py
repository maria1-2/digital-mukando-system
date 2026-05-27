from django.db import models
from decimal import Decimal
from django.contrib.auth.models import AbstractUser


# ─────────────────────────────────────────────────────────────────────────────
# User model
# Extends Django's built-in AbstractUser so we keep all authentication features
# (password hashing, permissions, sessions) while adding Mukando-specific fields.
# ─────────────────────────────────────────────────────────────────────────────
class User(AbstractUser):
    # role: 'member' = regular savings participant; 'admin' = group treasurer/manager.
    # Admin is the only role that can approve loans, distribute shares, and close sessions.
    ROLE_CHOICES = [('member', 'Member'), ('admin', 'Admin')]

    # status lifecycle:
    #   pending   → newly registered, awaiting admin activation (cannot log in yet)
    #   active    → fully onboarded, can contribute and borrow
    #   suspended → blocked from all transactions until reinstated by admin
    STATUS_CHOICES = [('pending', 'Pending'), ('active', 'Active'), ('suspended', 'Suspended')]

    phone = models.CharField(max_length=20, blank=True)         # Optional contact number
    national_id = models.CharField(max_length=50, blank=True)   # Government ID — used for KYC checks
    role = models.CharField(max_length=10, choices=ROLE_CHOICES, default='member')
    status = models.CharField(max_length=15, choices=STATUS_CHOICES, default='active')
    date_joined_group = models.DateField(auto_now_add=True)     # Auto-stamped when account is created
    # Expo push token stored per-user so push notifications can be sent server-side.
    # Value starts with 'ExponentPushToken[...]' when valid; empty string when not registered.
    expo_push_token = models.CharField(max_length=200, blank=True, default='')


# ─────────────────────────────────────────────────────────────────────────────
# MukandoGroup model
# Represents the savings group itself. There is normally only ONE group in the
# system (fetched via get_default_group()). All financial configuration that
# applies to every member lives here — contribution amounts, interest rates,
# penalty rates, and session boundaries.
# ─────────────────────────────────────────────────────────────────────────────
class MukandoGroup(models.Model):
    # How often members are expected to make contributions.
    # This drives expected_count calculations in the credit-scoring engine.
    CONTRIBUTION_CYCLE_CHOICES = [('weekly', 'Weekly'), ('bi-weekly', 'Bi-Weekly'), ('monthly', 'Monthly')]

    # session_status controls whether any new financial activity is allowed:
    #   scheduled  → session dates are set but it has not started yet
    #   active     → contributions, loans, and repayments are open
    #   suspended  → temporarily paused (no new transactions)
    #   closed     → permanently ended; proceeds distribution can run
    SESSION_STATUS_CHOICES = [('scheduled', 'Scheduled'), ('active', 'Active'), ('closed', 'Closed'), ('suspended', 'Suspended')]
    
    name = models.CharField(max_length=200)
    contribution_amount = models.DecimalField(max_digits=10, decimal_places=2)   # Fixed amount every member must pay per cycle
    contribution_cycle = models.CharField(max_length=20, choices=CONTRIBUTION_CYCLE_CHOICES, default='monthly')

    # How many months from session start are contributions accepted.
    # After this window, the contribute endpoint rejects new payments.
    contribution_window_months = models.PositiveIntegerField(default=3)

    # Loan interest rate applied at approval time (percentage of principal).
    # Formula: total_repayable = principal × (1 + interest_rate/100)
    interest_rate = models.DecimalField(max_digits=5, decimal_places=2, default=10)

    # Annualized or periodic late penalty rate applied to overdue loans (percentage).
    # Added on top of base interest when a repayment is made after loan.due_date.
    # Formula: penalty = principal × (late_penalty_rate/100)
    late_penalty_rate = models.DecimalField(max_digits=5, decimal_places=2, default=Decimal('2.00'))
    
    # Session date boundaries. If end_date is set and today > end_date the session
    # is auto-closed by validate_session_active() on the next transaction attempt.
    start_date = models.DateField(null=True, blank=True)
    end_date = models.DateField(null=True, blank=True)
    session_status = models.CharField(max_length=20, choices=SESSION_STATUS_CHOICES, default='active')
    session_notes = models.TextField(blank=True, default='')   # Admin free-text remarks for the session
    
    created_at = models.DateTimeField(auto_now_add=True)
    # Members M2M: all users who belong to this group.
    # New registrations are added automatically by RegisterView.post().
    members = models.ManyToManyField(User, related_name='mukando_groups', blank=True)


# ─────────────────────────────────────────────────────────────────────────────
# Contribution model
# Records each savings payment made by a member for a specific month/period.
# The credit-scoring engine counts completed contributions to evaluate a member's
# reliability score (contribution_history_score, weighted at 40% of overall score).
# ─────────────────────────────────────────────────────────────────────────────
class Contribution(models.Model):
    # 'late' status is set when a contribution is recorded after the expected deadline.
    STATUS_CHOICES = [('pending', 'Pending'), ('completed', 'Completed'), ('late', 'Late')]

    member = models.ForeignKey(User, on_delete=models.CASCADE, related_name='contributions')
    group = models.ForeignKey(MukandoGroup, on_delete=models.CASCADE, related_name='contributions')
    amount = models.DecimalField(max_digits=10, decimal_places=2)  # Should normally equal group.contribution_amount
    month = models.CharField(max_length=30)         # Human-readable label e.g. "January 2025"
    payment_date = models.DateField(auto_now_add=True)  # Server-stamped on record creation
    status = models.CharField(max_length=15, choices=STATUS_CHOICES, default='completed')
    # Receipt number is generated as 'MKD-XXXXXX' (6 random hex chars) in views.perform_create().
    # unique=True prevents accidental duplicate receipts.
    receipt_number = models.CharField(max_length=50, unique=True)


# ─────────────────────────────────────────────────────────────────────────────
# Loan model
# Tracks the full lifecycle of a member's borrowing request:
#   pending → approved (or rejected) → repaid
#
# Financial rule:
#   total_repayable = amount × (1 + interest_rate/100)     [set at approval]
#   If overdue:  total_repayable += amount × (late_penalty_rate/100) [added at repayment time]
#
# amount_repaid accumulates with each LoanRepayment record.
# When amount_repaid >= total_repayable the loan is auto-marked 'repaid'.
# ─────────────────────────────────────────────────────────────────────────────
class Loan(models.Model):
    STATUS_CHOICES = [('pending', 'Pending'), ('approved', 'Approved'), ('rejected', 'Rejected'), ('repaid', 'Repaid')]

    member = models.ForeignKey(User, on_delete=models.CASCADE, related_name='loans')
    group = models.ForeignKey(MukandoGroup, on_delete=models.CASCADE, related_name='loans')
    amount = models.DecimalField(max_digits=10, decimal_places=2)          # Principal borrowed
    interest_rate = models.DecimalField(max_digits=5, decimal_places=2)    # Rate snapshot at approval time
    status = models.CharField(max_length=15, choices=STATUS_CHOICES, default='pending')

    # Duration determines how the due_date is calculated upon approval:
    #   daily → +1 day, weekly → +7 days, bi-weekly → +14 days, monthly → +30 days
    DURATION_CHOICES = [('daily', 'Daily'), ('weekly', 'Weekly'), ('bi-weekly', 'Bi-Weekly'), ('monthly', 'Monthly')]
    duration = models.CharField(max_length=20, choices=DURATION_CHOICES, default='monthly')

    purpose = models.TextField()                            # Member-provided reason for borrowing
    request_date = models.DateField(auto_now_add=True)     # Auto-set when loan request is submitted
    approval_date = models.DateField(null=True, blank=True) # Set when admin approves
    due_date = models.DateField(null=True, blank=True)      # Computed from approval_date + duration

    # total_repayable is locked in at approval. If the member repays late, LoanRepayView
    # recalculates and updates this value to include the late penalty before recording payment.
    total_repayable = models.DecimalField(max_digits=10, decimal_places=2)

    # Running sum of all repayment amounts (principal + interest + penalties combined).
    amount_repaid = models.DecimalField(max_digits=10, decimal_places=2, default=0)


# ─────────────────────────────────────────────────────────────────────────────
# LoanRepayment model
# Each row is one payment event against a loan.
# interest_portion is split out so get_realized_interest_total() can sum only
# the interest that came in, keeping the investment pool calculation accurate.
# ─────────────────────────────────────────────────────────────────────────────
class LoanRepayment(models.Model):
    loan = models.ForeignKey(Loan, on_delete=models.CASCADE, related_name='repayments')
    amount = models.DecimalField(max_digits=10, decimal_places=2)           # Total payment amount (principal + interest)
    # interest_portion: how much of this payment covers interest/penalty.
    # Computed in LoanRepayView.post() using the remaining interest owed before
    # counting principal overpayment.
    interest_portion = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    repayment_date = models.DateField(auto_now_add=True)  # Server-stamped on creation


# ─────────────────────────────────────────────────────────────────────────────
# InvestmentRecord model
# Tracks projects funded from the interest/proceeds investment pool.
# Only realized interest (from fully repaid loans) is considered available for
# investment. The investment pool formula is:
#   available = interest_collected − active_investment_capital + completed_investment_profit
# ─────────────────────────────────────────────────────────────────────────────
class InvestmentRecord(models.Model):
    STATUS_CHOICES = [('active', 'Active'), ('complete', 'Complete')]

    group = models.ForeignKey(MukandoGroup, on_delete=models.CASCADE, related_name='investments')
    project_name = models.CharField(max_length=200)
    status = models.CharField(max_length=15, choices=STATUS_CHOICES, default='active')
    category = models.CharField(max_length=100, default='General')  # e.g. Agriculture, Retail, Property
    start_date = models.DateField()
    target_completion_date = models.DateField(null=True, blank=True)  # Planned end date
    completed_date = models.DateField(null=True, blank=True)          # Actual completion date (set by InvestmentCompleteView)
    budgeted_capital = models.DecimalField(max_digits=12, decimal_places=2)   # Capital committed from the interest pool
    estimated_profit = models.DecimalField(max_digits=12, decimal_places=2)   # Projected return at project creation
    # Actuals are null until admin marks project complete via InvestmentCompleteView.post()
    actual_revenue = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    actual_expenses = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    actual_profit = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)  # = actual_revenue - actual_expenses
    entered_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True)  # Admin who created the record
    entered_date = models.DateField(auto_now_add=True)
    notes = models.TextField(blank=True)


# ─────────────────────────────────────────────────────────────────────────────
# Notification model
# In-app alert/event feed. Created by the _notify() helper in views.py every
# time a significant financial event occurs (contribution, loan approval, etc.).
# Expo push notifications are also dispatched for members with a registered token.
# ─────────────────────────────────────────────────────────────────────────────
class Notification(models.Model):
    # notification_type is used by the mobile app to choose icons and colors.
    TYPE_CHOICES = [('payment', 'Payment'), ('loan', 'Loan'), ('admin', 'Admin'), ('general', 'General')]
    member = models.ForeignKey(User, on_delete=models.CASCADE, related_name='notifications')
    title = models.CharField(max_length=200)
    message = models.TextField()
    notification_type = models.CharField(max_length=20, choices=TYPE_CHOICES, default='general')
    created_at = models.DateTimeField(auto_now_add=True)
    is_read = models.BooleanField(default=False)  # Flipped to True by MarkNotificationReadView


# ─────────────────────────────────────────────────────────────────────────────
# PasswordResetToken model
# Stores a short-lived hashed OTP for the password-reset flow.
# Security design:
#   1. A 6-digit OTP is generated using secrets.randbelow() (cryptographically secure).
#   2. Only the SHA-256 hex digest is stored — the raw OTP is emailed and never persisted.
#   3. Tokens expire after 15 minutes (controlled in ForgotPasswordView).
#   4. used=True prevents replay after the password has been changed.
#   5. Any previous unused tokens for the same user are deleted before a new one is issued.
# ─────────────────────────────────────────────────────────────────────────────
class PasswordResetToken(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='reset_tokens')
    token_hash = models.CharField(max_length=64)   # SHA-256 hex of the 6-digit OTP (64 chars)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()            # Set to now + 15 minutes in ForgotPasswordView
    used = models.BooleanField(default=False)      # Marked True immediately before password is changed

    class Meta:
        ordering = ['-created_at']  # Newest token first when querying


# ─────────────────────────────────────────────────────────────────────────────
# ShareDistribution model
# Immutable audit record written when DistributeSharesView runs a proceeds payout.
# One row per member per distribution event.
# Formula per member:
#   share_amount        = total_proceeds / active_member_count
#   loan_repaid_from_share = min(share_amount, outstanding_loan_balance)
#   net_received        = share_amount - loan_repaid_from_share
# This record is also the anchor date for _latest_distribution_date() which
# resets the cycle window used in subsequent proceeds calculations.
# ─────────────────────────────────────────────────────────────────────────────
class ShareDistribution(models.Model):
    member = models.ForeignKey(User, on_delete=models.CASCADE, related_name='share_distributions')
    group = models.ForeignKey(MukandoGroup, on_delete=models.CASCADE, related_name='share_distributions')
    share_amount = models.DecimalField(max_digits=12, decimal_places=2)          # Equal share before loan deduction
    loan_repaid_from_share = models.DecimalField(max_digits=12, decimal_places=2, default=0)  # Auto-deducted if member has outstanding loans
    net_received = models.DecimalField(max_digits=12, decimal_places=2)          # Cash actually disbursed to member
    distributed_date = models.DateField(auto_now_add=True)  # Date of distribution event
    notes = models.TextField(blank=True)


# ─────────────────────────────────────────────────────────────────────────────
# GroupChatMessage model
# Stores in-app group chat messages. All members and admins of the group can
# post and read messages. The mobile chat screen polls this endpoint for new rows.
# ─────────────────────────────────────────────────────────────────────────────
class GroupChatMessage(models.Model):
    group = models.ForeignKey(MukandoGroup, on_delete=models.CASCADE, related_name='chat_messages')
    sender = models.ForeignKey(User, on_delete=models.CASCADE, related_name='chat_messages')
    message = models.TextField(max_length=1000)    # Hard-capped at 1000 chars to prevent abuse
    created_at = models.DateTimeField(auto_now_add=True)


# ─────────────────────────────────────────────────────────────────────────────
# MemberCreditScore model
# Point-in-time snapshot of a member's calculated credit score.
# Written every time MemberCreditScoreView is called so the ML system has a
# historical series to train on (once REAL_DATA_THRESHOLD rows accumulate).
#
# Score breakdown (weights in _calculate_member_credit_profile):
#   contribution_history  40% — completed contributions vs expected count
#   payment_timeliness    30% — on-time loan repayments vs total loans
#   debt_capacity         20% — outstanding principal vs contribution total
#   loan_status           10% — penalty for overdue/penalised loans
#
# risk_level thresholds: score >= 80 → LOW, >= 60 → MEDIUM, else → HIGH
# max_borrowable = max($100, contribution_total × 0.5 × (score/100))
# ─────────────────────────────────────────────────────────────────────────────
class MemberCreditScore(models.Model):
    RISK_LEVEL_CHOICES = [('LOW', 'Low'), ('MEDIUM', 'Medium'), ('HIGH', 'High')]
    
    member = models.ForeignKey(User, on_delete=models.CASCADE, related_name='credit_score_history')
    group = models.ForeignKey(MukandoGroup, on_delete=models.CASCADE, related_name='member_credit_scores')
    score = models.PositiveIntegerField()           # 0-100 composite score
    risk_level = models.CharField(max_length=10, choices=RISK_LEVEL_CHOICES)
    max_borrowable = models.DecimalField(max_digits=10, decimal_places=2)  # Maximum loan the member can request
    contribution_streak = models.PositiveIntegerField()          # Consecutive on-time payments (reserved for future use)
    payment_on_time_rate = models.DecimalField(max_digits=5, decimal_places=2)  # 0-100%
    # factors_json stores the four sub-scores used to compute the composite score:
    # { contribution_history, payment_timeliness, debt_capacity, loan_status }
    # These are the feature inputs for the ML default-risk model (ml_models.py).
    factors_json = models.JSONField(default=dict)
    calculated_at = models.DateTimeField(auto_now_add=True)
    
    class Meta:
        ordering = ['-calculated_at']   # Most recent snapshot first
        indexes = [
            # Speeds up per-member history queries (MemberCreditScoreHistoryView)
            models.Index(fields=['member', '-calculated_at']),
            # Speeds up per-group admin dashboards
            models.Index(fields=['group', '-calculated_at']),
        ]


# ─────────────────────────────────────────────────────────────────────────────
# LoanRiskSnapshot model
# Point-in-time ML prediction record written every time LoanDefaultPredictionView
# is called. Stores the output of ml_models.predict_default_probability() so
# admins can review the risk history of any individual loan.
#
# risk_level thresholds: probability >= 80 → CRITICAL, >= 60 → HIGH (but MEDIUM
# label), >= 35 → MEDIUM, else → SAFE  [see _calculate_default_prediction()]
# ─────────────────────────────────────────────────────────────────────────────
class LoanRiskSnapshot(models.Model):
    RISK_LEVEL_CHOICES = [('SAFE', 'Safe'), ('MEDIUM', 'Medium'), ('CRITICAL', 'Critical')]
    
    loan = models.ForeignKey(Loan, on_delete=models.CASCADE, related_name='risk_snapshots')
    default_probability = models.PositiveIntegerField()   # 0-100 (percentage) predicted by ML model
    risk_level = models.CharField(max_length=10, choices=RISK_LEVEL_CHOICES)
    # red_flags: array of human-readable reason strings explaining the risk rating
    red_flags = models.JSONField(default=list)
    # feature_importances_json: Gini importance values from the Random Forest model
    # { feature_name: importance_value } — empty dict when rule-based fallback was used
    feature_importances_json = models.JSONField(default=dict, blank=True)
    calculated_at = models.DateTimeField(auto_now_add=True)
    
    class Meta:
        ordering = ['-calculated_at']   # Most recent prediction first
        indexes = [
            # Speeds up LoanRiskHistoryView queries for a specific loan
            models.Index(fields=['loan', '-calculated_at']),
        ]