from rest_framework import generics, status, permissions
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.views import TokenObtainPairView
from django.http import HttpResponse
from django.db import models
from django.utils import timezone
from datetime import timedelta, date
from decimal import Decimal
import uuid
from io import BytesIO
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
from reportlab.pdfgen import canvas
from .models import User, Contribution, Loan, LoanRepayment, InvestmentRecord, Notification, MukandoGroup, ShareDistribution
from .serializers import (
    CustomTokenObtainPairSerializer, UserSerializer, UserRegistrationSerializer,
    ContributionSerializer, LoanSerializer, LoanRepaymentSerializer,
    InvestmentRecordSerializer, InvestmentCompleteSerializer, NotificationSerializer,
    GroupSettingsSerializer, ShareDistributionSerializer,
)


# Keep a singleton-like group record for settings and pool calculations.
def get_default_group():
    group = MukandoGroup.objects.first()
    if group:
        return group

    return MukandoGroup.objects.create(
        name='Mukando Savings Group',
        contribution_amount=Decimal('250.00'),
        contribution_cycle='monthly',
        interest_rate=Decimal('10.00'),
    )


# Only interest from fully settled loans is treated as realized and distributable.
def get_realized_interest_total():
    return LoanRepayment.objects.filter(loan__status='repaid').aggregate(total=models.Sum('interest_portion'))['total'] or Decimal('0')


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

class CustomTokenObtainPairView(TokenObtainPairView):
    serializer_class = CustomTokenObtainPairSerializer
    permission_classes = [permissions.AllowAny]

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
            Notification.objects.create(member=user, title='Login Successful', message=f'Welcome back, {user.get_full_name()}! You have successfully logged in.', notification_type='general')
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
        return Response({'message': f'Welcome to Mukando, {user.get_full_name()}!'}, status=status.HTTP_201_CREATED)

class ForgotPasswordView(APIView):
    permission_classes = [permissions.AllowAny]
    def post(self, request):
        email = request.data.get('email', '')
        try:
            User.objects.get(email=email)
            return Response({'message': 'Password reset instructions sent to your email.'})
        except User.DoesNotExist:
            return Response({'detail': 'No account found with this email.'}, status=status.HTTP_404_NOT_FOUND)

class MeView(generics.RetrieveUpdateAPIView):
    serializer_class = UserSerializer
    def get_object(self): return self.request.user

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
            Notification.objects.create(member=user, title=f'Account {new_status.capitalize()}', message=f'Your account has been {new_status} by the administrator.', notification_type='admin')

class ContributionListCreateView(generics.ListCreateAPIView):
    serializer_class = ContributionSerializer
    def get_queryset(self):
        return Contribution.objects.all().order_by('-payment_date', '-id')

    def perform_create(self, serializer):
        group = get_default_group()
        receipt = f'MKD-{uuid.uuid4().hex[:6].upper()}'
        contrib = serializer.save(member=self.request.user, group=group, receipt_number=receipt)
        Notification.objects.create(member=self.request.user, title='Contribution Recorded', message=f'Your contribution of ${contrib.amount} has been recorded. Receipt: {receipt}', notification_type='payment')

class LoanListCreateView(generics.ListCreateAPIView):
    serializer_class = LoanSerializer
    def get_queryset(self):
        return Loan.objects.all().order_by('-request_date', '-id')

    def perform_create(self, serializer):
        # Eligibility rule 1: suspended users cannot borrow.
        if self.request.user.status == 'suspended':
            raise permissions.PermissionDenied('Suspended members cannot request loans.')

        # Eligibility rule 2: user must have at least one completed contribution.
        has_completed_contribution = Contribution.objects.filter(
            member=self.request.user,
            status='completed'
        ).exists()
        if not has_completed_contribution:
            raise permissions.PermissionDenied('You are not eligible for a loan until you make at least one contribution.')

        # Eligibility rule 3: only one active outstanding loan at a time.
        has_outstanding_loan = Loan.objects.filter(
            member=self.request.user,
            status='approved'
        ).exclude(amount_repaid__gte=models.F('total_repayable')).exists()
        if has_outstanding_loan:
            raise permissions.PermissionDenied('You are not eligible for a new loan while you still have an outstanding loan balance.')

        group = get_default_group()
        amount = serializer.validated_data['amount']
        interest = float(group.interest_rate) / 100
        total = float(amount) * (1 + interest)
        loan = serializer.save(member=self.request.user, group=group, interest_rate=group.interest_rate, total_repayable=total)
        Notification.objects.create(member=self.request.user, title='Loan Request Submitted', message=f'Your loan request of ${amount} is under review.', notification_type='loan')
        for admin in User.objects.filter(role='admin'):
            Notification.objects.create(member=admin, title='New Loan Request', message=f'{self.request.user.get_full_name()} has requested a loan of ${amount}.', notification_type='admin')

class LoanApproveView(APIView):
    def post(self, request, pk):
        try:
            loan = Loan.objects.get(pk=pk)
        except Loan.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)

        # Approval guard: do not approve a loan that exceeds liquid contribution cash.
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
        loan.due_date = date.today() + timedelta(days=90)
        loan.save()
        Notification.objects.create(member=loan.member, title='Loan Approved', message=f'Your loan of ${loan.amount} has been approved! Repayment due by {loan.due_date}.', notification_type='loan')
        return Response({'message': 'Loan approved successfully.'})

class LoanRejectView(APIView):
    def post(self, request, pk):
        try:
            loan = Loan.objects.get(pk=pk)
        except Loan.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)
        loan.status = 'rejected'
        loan.save()
        Notification.objects.create(member=loan.member, title='Loan Rejected', message=f'Your loan request of ${loan.amount} has been rejected.', notification_type='loan')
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

        # Split repayment so interest portion is tracked before principal overpayment.
        total_interest_due = max(loan.total_repayable - loan.amount, Decimal('0'))
        interest_paid = loan.repayments.aggregate(total=models.Sum('interest_portion'))['total'] or Decimal('0')
        remaining_interest = max(total_interest_due - interest_paid, Decimal('0'))
        interest_portion = min(amount, remaining_interest)

        LoanRepayment.objects.create(loan=loan, amount=amount, interest_portion=interest_portion)
        loan.amount_repaid = Decimal(str(loan.amount_repaid)) + amount
        if loan.amount_repaid >= loan.total_repayable:
            loan.status = 'repaid'
        loan.save()
        Notification.objects.create(member=loan.member, title='Repayment Received', message=f'Your loan repayment of ${amount} has been received.', notification_type='loan')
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
        # Guard investment allocation to funds currently available in investment pool.
        group = get_default_group()
        interest_collected = get_realized_interest_total()
        allocated_capital = InvestmentRecord.objects.aggregate(total=models.Sum('budgeted_capital'))['total'] or Decimal('0')
        available_investment_pool = interest_collected - allocated_capital
        if serializer.validated_data['budgeted_capital'] > available_investment_pool:
            raise permissions.PermissionDenied(
                f'Budgeted capital exceeds investment pool. Available: ${available_investment_pool:.2f}'
            )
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
                Notification.objects.create(
                    member=member,
                    title='Share Distribution',
                    message=f'You have received a share of ${net_received:.2f}. Loan repayment: ${loan_repaid_original:.2f}.',
                    notification_type='general'
                )
            else:
                Notification.objects.create(
                    member=member,
                    title='Share Distribution',
                    message=f'You have received a share of ${net_received:.2f}.',
                    notification_type='general'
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
