from django.db import models
from django.contrib.auth.models import AbstractUser


# App user model extends Django auth with group/member lifecycle fields.
class User(AbstractUser):
    ROLE_CHOICES = [('member', 'Member'), ('admin', 'Admin')]
    STATUS_CHOICES = [('active', 'Active'), ('suspended', 'Suspended')]
    phone = models.CharField(max_length=20, blank=True)
    national_id = models.CharField(max_length=50, blank=True)
    role = models.CharField(max_length=10, choices=ROLE_CHOICES, default='member')
    status = models.CharField(max_length=15, choices=STATUS_CHOICES, default='active')
    date_joined_group = models.DateField(auto_now_add=True)


# Stores group-level financial configuration used in loan/proceeds calculations.
class MukandoGroup(models.Model):
    CONTRIBUTION_CYCLE_CHOICES = [('weekly', 'Weekly'), ('bi-weekly', 'Bi-Weekly'), ('monthly', 'Monthly')]
    name = models.CharField(max_length=200)
    contribution_amount = models.DecimalField(max_digits=10, decimal_places=2)
    contribution_cycle = models.CharField(max_length=20, choices=CONTRIBUTION_CYCLE_CHOICES, default='monthly')
    interest_rate = models.DecimalField(max_digits=5, decimal_places=2, default=10)
    created_at = models.DateTimeField(auto_now_add=True)
    members = models.ManyToManyField(User, related_name='mukando_groups', blank=True)


# A member's periodic savings payment.
class Contribution(models.Model):
    STATUS_CHOICES = [('pending', 'Pending'), ('completed', 'Completed'), ('late', 'Late')]
    member = models.ForeignKey(User, on_delete=models.CASCADE, related_name='contributions')
    group = models.ForeignKey(MukandoGroup, on_delete=models.CASCADE, related_name='contributions')
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    month = models.CharField(max_length=30)
    payment_date = models.DateField(auto_now_add=True)
    status = models.CharField(max_length=15, choices=STATUS_CHOICES, default='completed')
    receipt_number = models.CharField(max_length=50, unique=True)


# Loan principal + computed repayment terms for a member.
class Loan(models.Model):
    STATUS_CHOICES = [('pending', 'Pending'), ('approved', 'Approved'), ('rejected', 'Rejected'), ('repaid', 'Repaid')]
    member = models.ForeignKey(User, on_delete=models.CASCADE, related_name='loans')
    group = models.ForeignKey(MukandoGroup, on_delete=models.CASCADE, related_name='loans')
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    interest_rate = models.DecimalField(max_digits=5, decimal_places=2)
    status = models.CharField(max_length=15, choices=STATUS_CHOICES, default='pending')
    purpose = models.TextField()
    request_date = models.DateField(auto_now_add=True)
    approval_date = models.DateField(null=True, blank=True)
    due_date = models.DateField(null=True, blank=True)
    total_repayable = models.DecimalField(max_digits=10, decimal_places=2)
    amount_repaid = models.DecimalField(max_digits=10, decimal_places=2, default=0)


# Individual repayment transaction, with interest tracked explicitly.
class LoanRepayment(models.Model):
    loan = models.ForeignKey(Loan, on_delete=models.CASCADE, related_name='repayments')
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    interest_portion = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    repayment_date = models.DateField(auto_now_add=True)


# Tracks investments funded by interest/proceeds pool.
class InvestmentRecord(models.Model):
    STATUS_CHOICES = [('active', 'Active'), ('complete', 'Complete')]
    group = models.ForeignKey(MukandoGroup, on_delete=models.CASCADE, related_name='investments')
    project_name = models.CharField(max_length=200)
    status = models.CharField(max_length=15, choices=STATUS_CHOICES, default='active')
    category = models.CharField(max_length=100, default='General')
    start_date = models.DateField()
    target_completion_date = models.DateField(null=True, blank=True)
    completed_date = models.DateField(null=True, blank=True)
    budgeted_capital = models.DecimalField(max_digits=12, decimal_places=2)
    estimated_profit = models.DecimalField(max_digits=12, decimal_places=2)
    actual_revenue = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    actual_expenses = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    actual_profit = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    entered_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True)
    entered_date = models.DateField(auto_now_add=True)
    notes = models.TextField(blank=True)


# In-app event/alert feed for members and admins.
class Notification(models.Model):
    TYPE_CHOICES = [('payment', 'Payment'), ('loan', 'Loan'), ('admin', 'Admin'), ('general', 'General')]
    member = models.ForeignKey(User, on_delete=models.CASCADE, related_name='notifications')
    title = models.CharField(max_length=200)
    message = models.TextField()
    notification_type = models.CharField(max_length=20, choices=TYPE_CHOICES, default='general')
    created_at = models.DateTimeField(auto_now_add=True)
    is_read = models.BooleanField(default=False)


# Immutable snapshot row for each distribution payout per member.
class ShareDistribution(models.Model):
    member = models.ForeignKey(User, on_delete=models.CASCADE, related_name='share_distributions')
    group = models.ForeignKey(MukandoGroup, on_delete=models.CASCADE, related_name='share_distributions')
    share_amount = models.DecimalField(max_digits=12, decimal_places=2)
    loan_repaid_from_share = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    net_received = models.DecimalField(max_digits=12, decimal_places=2)
    distributed_date = models.DateField(auto_now_add=True)
    notes = models.TextField(blank=True)


# Group-level chat messages sent by members/admins.
class GroupChatMessage(models.Model):
    group = models.ForeignKey(MukandoGroup, on_delete=models.CASCADE, related_name='chat_messages')
    sender = models.ForeignKey(User, on_delete=models.CASCADE, related_name='chat_messages')
    message = models.TextField(max_length=1000)
    created_at = models.DateTimeField(auto_now_add=True)