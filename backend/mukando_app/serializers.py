from rest_framework import serializers
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer
from .models import User, MukandoGroup, Contribution, Loan, LoanRepayment, InvestmentRecord, Notification, ShareDistribution, GroupChatMessage, MemberCreditScore, LoanRiskSnapshot


# ─────────────────────────────────────────────────────────────────────────────
# GroupSettingsSerializer
# Translates between Django's snake_case model field names and the camelCase
# field names expected by the mobile app API contract.
# The 'source' argument on each field handles the name mapping automatically.
# Used by GroupSettingsView (GET public, PATCH admin-only).
# ─────────────────────────────────────────────────────────────────────────────
class GroupSettingsSerializer(serializers.ModelSerializer):
    groupName = serializers.CharField(source='name')
    contributionAmount = serializers.DecimalField(source='contribution_amount', max_digits=10, decimal_places=2)
    contributionCycle = serializers.CharField(source='contribution_cycle')
    contributionWindowMonths = serializers.IntegerField(source='contribution_window_months', required=False)
    interestRate = serializers.DecimalField(source='interest_rate', max_digits=5, decimal_places=2)
    latePenaltyRate = serializers.DecimalField(source='late_penalty_rate', max_digits=5, decimal_places=2)
    startDate = serializers.DateField(source='start_date', required=False, allow_null=True)
    endDate = serializers.DateField(source='end_date', required=False, allow_null=True)
    sessionStatus = serializers.CharField(source='session_status', required=False)
    sessionNotes = serializers.CharField(source='session_notes', required=False)

    class Meta:
        model = MukandoGroup
        fields = ['groupName', 'contributionAmount', 'contributionCycle', 'contributionWindowMonths', 'interestRate', 'latePenaltyRate', 'startDate', 'endDate', 'sessionStatus', 'sessionNotes']

# ─────────────────────────────────────────────────────────────────────────────
# CustomTokenObtainPairSerializer
# Extends SimpleJWT's default serializer to:
#   1. Allow login by email address (SimpleJWT only accepts username by default).
#   2. Embed role, status, and name claims directly in the JWT access token so
#      the mobile app can gate UI rendering immediately after login without an
#      extra /me API call.
# ─────────────────────────────────────────────────────────────────────────────
class CustomTokenObtainPairSerializer(TokenObtainPairSerializer):
    def validate(self, attrs):
        # Allow login by email while still satisfying SimpleJWT's username expectation.
        # If the identifier contains '@' and no username is set, look up the user by email.
        identifier = attrs.get('username') or attrs.get('email')
        if identifier and '@' in identifier and not attrs.get('username'):
            user = User.objects.filter(email__iexact=identifier).first()
            if user:
                attrs['username'] = user.username
        return super().validate(attrs)

    @classmethod
    def get_token(cls, user):
        # Include role/status claims so the client can gate UI immediately after login.
        # These are read from the decoded JWT on the mobile side (AuthContext).
        token = super().get_token(user)
        token['name'] = user.get_full_name()
        token['role'] = user.role
        token['status'] = user.status
        return token

# ─────────────────────────────────────────────────────────────────────────────
# UserSerializer — read/update serializer for existing user profiles.
# id and date_joined_group are read-only to prevent tampering via PATCH.
# ─────────────────────────────────────────────────────────────────────────────
class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ['id', 'username', 'email', 'first_name', 'last_name', 'phone', 'national_id', 'role', 'status', 'date_joined_group']
        read_only_fields = ['id', 'date_joined_group']

# ─────────────────────────────────────────────────────────────────────────────
# UserRegistrationSerializer
# Used by RegisterView (public endpoint, no auth required).
# Password is write-only so it is never returned in any API response.
# Bootstrap rule: the very first registered user automatically becomes admin.
# All subsequent users start as 'pending' and require admin activation.
# ─────────────────────────────────────────────────────────────────────────────
class UserRegistrationSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, min_length=6)
    class Meta:
        model = User
        fields = ['username', 'email', 'first_name', 'last_name', 'password', 'phone', 'national_id']
    def create(self, validated_data):
        # Bootstrap rule: first registered account becomes system admin.
        is_first_user = User.objects.count() == 0
        validated_data.setdefault('username', validated_data['email'])
        # create_user() hashes the password properly using Django's password hasher
        user = User.objects.create_user(**validated_data)

        if is_first_user:
            # First user becomes the admin and is active immediately.
            user.role = 'admin'
            user.is_staff = True
            user.is_superuser = True
            user.status = 'active'
            user.save()
            return user

        # All subsequent registrations require admin approval before they can log in.
        # The CustomTokenObtainPairView.post() will reject 'pending' users at login time.
        user.status = 'pending'
        user.role = 'member'
        user.is_staff = False
        user.is_superuser = False
        user.save()
        return user

# ─────────────────────────────────────────────────────────────────────────────
# ContributionSerializer
# member_name is a computed field (not stored) so the mobile app can display
# the contributor's name without an extra member lookup.
# member, group, payment_date, and receipt_number are all set server-side in
# ContributionListCreateView.perform_create() — never supplied by the client.
# ─────────────────────────────────────────────────────────────────────────────
class ContributionSerializer(serializers.ModelSerializer):
    member_name = serializers.SerializerMethodField()
    def get_member_name(self, obj): return obj.member.get_full_name()
    class Meta:
        model = Contribution
        fields = '__all__'
        read_only_fields = ['member', 'group', 'payment_date', 'receipt_number']

# ─────────────────────────────────────────────────────────────────────────────
# LoanSerializer
# All financial computed fields (interest_rate, total_repayable, amount_repaid,
# dates) are read-only — they are set by the server to prevent tampering.
# member_name is a convenience field for display on the mobile loan list screen.
# ─────────────────────────────────────────────────────────────────────────────
class LoanSerializer(serializers.ModelSerializer):
    member_name = serializers.SerializerMethodField()
    def get_member_name(self, obj): return obj.member.get_full_name()
    class Meta:
        model = Loan
        fields = '__all__'
        read_only_fields = ['member', 'group', 'interest_rate', 'request_date', 'approval_date', 'due_date', 'total_repayable', 'amount_repaid']

class LoanRepaymentSerializer(serializers.ModelSerializer):
    class Meta:
        model = LoanRepayment
        fields = '__all__'

# ─────────────────────────────────────────────────────────────────────────────
# InvestmentRecordSerializer
# entered_by_name is a computed display field (the admin's full name).
# Financial outcome fields (actual_*, completed_date) are read-only and only
# updated through the dedicated InvestmentCompleteView endpoint.
# ─────────────────────────────────────────────────────────────────────────────
class InvestmentRecordSerializer(serializers.ModelSerializer):
    entered_by_name = serializers.SerializerMethodField()
    def get_entered_by_name(self, obj): return obj.entered_by.get_full_name() if obj.entered_by else ''

    start_date = serializers.DateField(required=False)

    class Meta:
        model = InvestmentRecord
        fields = '__all__'
        read_only_fields = ['group', 'entered_by', 'entered_date', 'status', 'completed_date', 'actual_profit', 'actual_revenue', 'actual_expenses']

# ─────────────────────────────────────────────────────────────────────────────
# InvestmentCompleteSerializer
# Thin input serializer used by InvestmentCompleteView.post() to validate
# the actuals submitted when an admin marks a project as complete.
# actual_profit is computed server-side as actual_revenue - actual_expenses.
# ─────────────────────────────────────────────────────────────────────────────
class InvestmentCompleteSerializer(serializers.Serializer):
    actual_revenue = serializers.DecimalField(max_digits=12, decimal_places=2)
    actual_expenses = serializers.DecimalField(max_digits=12, decimal_places=2)
    completion_notes = serializers.CharField(required=False, allow_blank=True)

# ─────────────────────────────────────────────────────────────────────────────
# NotificationSerializer — exposes all notification fields to the mobile app.
# Read from NotificationListView; is_read is updated via MarkNotificationReadView.
# ─────────────────────────────────────────────────────────────────────────────
class NotificationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Notification
        fields = '__all__'

# ─────────────────────────────────────────────────────────────────────────────
# ShareDistributionSerializer
# Used by ShareDistributionListView and returned by DistributeSharesView.
# member_name is a computed display field (avoids an extra member API call on mobile).
# distributed_date is auto-set server-side (read-only).
# ─────────────────────────────────────────────────────────────────────────────
class ShareDistributionSerializer(serializers.ModelSerializer):
    member_name = serializers.SerializerMethodField()

    class Meta:
        model = ShareDistribution
        fields = ['id', 'member', 'member_name', 'share_amount', 'loan_repaid_from_share', 'net_received', 'distributed_date', 'notes']
        read_only_fields = ['id', 'distributed_date']

    def get_member_name(self, obj):
        return obj.member.get_full_name() or obj.member.username

# ─────────────────────────────────────────────────────────────────────────────
# GroupChatMessageSerializer
# sender_name and sender_username are computed fields so the chat screen can
# display both the display name and @username without extra lookups.
# sender, created_at are server-controlled (read-only).
# ─────────────────────────────────────────────────────────────────────────────
class GroupChatMessageSerializer(serializers.ModelSerializer):
    sender_name = serializers.SerializerMethodField()
    sender_username = serializers.SerializerMethodField()

    class Meta:
        model = GroupChatMessage
        fields = ['id', 'sender', 'sender_name', 'sender_username', 'message', 'created_at']
        read_only_fields = ['id', 'sender', 'sender_name', 'sender_username', 'created_at']

    def get_sender_name(self, obj):
        return obj.sender.get_full_name() or obj.sender.username

    def get_sender_username(self, obj):
        return obj.sender.username


# ─────────────────────────────────────────────────────────────────────────────
# MemberCreditScoreSerializer
# Non-model serializer that validates the dict returned by
# _calculate_member_credit_profile(). All four sub-scores (0-100) and the
# composite score are included so the mobile credit screen can render a
# full breakdown chart.
# ─────────────────────────────────────────────────────────────────────────────
class MemberCreditScoreSerializer(serializers.Serializer):
    memberId = serializers.CharField()
    memberName = serializers.CharField()
    score = serializers.IntegerField()
    riskLevel = serializers.CharField()
    maxBorrowableAmount = serializers.DecimalField(max_digits=12, decimal_places=2)
    contributionHistoryScore = serializers.IntegerField()
    paymentTimelinessScore = serializers.IntegerField()
    debtCapacityScore = serializers.IntegerField()
    currentLoanStatusScore = serializers.IntegerField()
    reasons = serializers.ListField(child=serializers.CharField())


# ─────────────────────────────────────────────────────────────────────────────
# LoanDefaultPredictionSerializer
# Non-model serializer for the output of _calculate_default_prediction().
# confidence_lower/upper form a range around the ML probability estimate.
# reasonBreakdown is a structured list used by the mobile risk detail screen
# to render per-factor impact cards.
# mlMethod tells the mobile whether the result came from a trained model or
# the rule-based fallback (shown as a disclaimer on the UI).
# ─────────────────────────────────────────────────────────────────────────────
class LoanDefaultPredictionSerializer(serializers.Serializer):
    loanId = serializers.CharField()
    memberId = serializers.CharField()
    memberName = serializers.CharField()
    probability = serializers.IntegerField()
    confidence_lower = serializers.IntegerField(required=False, default=0)   # 25th-percentile across RF trees
    confidence_upper = serializers.IntegerField(required=False, default=100) # 75th-percentile across RF trees
    riskLevel = serializers.CharField()   # 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
    reasons = serializers.ListField(child=serializers.CharField())
    reasonBreakdown = serializers.ListField(child=serializers.DictField(), required=False, default=list)
    creditScore = serializers.IntegerField()
    maxBorrowableAmount = serializers.DecimalField(max_digits=12, decimal_places=2)
    mlMethod = serializers.CharField(required=False, default='rule_based')  # 'ml_model' or 'rule_based'
    featureImportances = serializers.DictField(required=False, default=dict) # Gini importance per feature


# ─────────────────────────────────────────────────────────────────────────────
# SettlementLoanSerializer / SessionSettlementSerializer
# Used by SessionSettlementView and SessionSettlementPdfView to summarize
# the financial state of the group at session close time.
# settlementReady = True only when there are no outstanding arrears.
# ─────────────────────────────────────────────────────────────────────────────
class SettlementLoanSerializer(serializers.Serializer):
    loanId = serializers.CharField()
    memberName = serializers.CharField()
    originalAmount = serializers.DecimalField(max_digits=12, decimal_places=2)
    outstandingPrincipal = serializers.DecimalField(max_digits=12, decimal_places=2)
    totalRepayable = serializers.DecimalField(max_digits=12, decimal_places=2)
    amountRepaid = serializers.DecimalField(max_digits=12, decimal_places=2)
    arrears = serializers.DecimalField(max_digits=12, decimal_places=2)  # amount still owed


class SessionSettlementSerializer(serializers.Serializer):
    groupName = serializers.CharField()
    sessionStatus = serializers.CharField()
    startDate = serializers.DateField(allow_null=True)
    endDate = serializers.DateField(allow_null=True)
    contributionTotal = serializers.DecimalField(max_digits=12, decimal_places=2)
    totalLoanedOut = serializers.DecimalField(max_digits=12, decimal_places=2)
    totalRepaid = serializers.DecimalField(max_digits=12, decimal_places=2)
    interestCollected = serializers.DecimalField(max_digits=12, decimal_places=2)
    latePenaltyCollected = serializers.DecimalField(max_digits=12, decimal_places=2)
    outstandingPrincipal = serializers.DecimalField(max_digits=12, decimal_places=2)
    outstandingArrears = serializers.DecimalField(max_digits=12, decimal_places=2)
    investmentPoolAvailable = serializers.DecimalField(max_digits=12, decimal_places=2)
    totalProceeds = serializers.DecimalField(max_digits=12, decimal_places=2)
    activeMembers = serializers.IntegerField()
    sharePerMember = serializers.DecimalField(max_digits=12, decimal_places=2)
    settlementReady = serializers.BooleanField()  # True = no arrears, safe to distribute
    outstandingLoans = SettlementLoanSerializer(many=True)


# ─────────────────────────────────────────────────────────────────────────────
# MemberCreditScoreHistorySerializer
# Serializes stored MemberCreditScore DB rows for the history API endpoint.
# memberName and groupName are computed so the client doesn't need extra lookups.
# factors_json exposes the four sub-score breakdown used to train the ML model.
# ─────────────────────────────────────────────────────────────────────────────
class MemberCreditScoreHistorySerializer(serializers.ModelSerializer):
    memberName = serializers.SerializerMethodField()
    groupName = serializers.SerializerMethodField()
    
    class Meta:
        model = MemberCreditScore
        fields = ['id', 'member', 'memberName', 'group', 'groupName', 'score', 'risk_level', 'max_borrowable', 
                  'contribution_streak', 'payment_on_time_rate', 'factors_json', 'calculated_at']
        read_only_fields = ['id', 'calculated_at']
    
    def get_memberName(self, obj):
        return obj.member.get_full_name() or obj.member.username
    
    def get_groupName(self, obj):
        return obj.group.name


# ─────────────────────────────────────────────────────────────────────────────
# LoanRiskSnapshotSerializer
# Serializes stored LoanRiskSnapshot DB rows for the risk history API endpoint.
# loanMemberId, memberName, and loanAmount are computed convenience fields
# so the mobile admin risk-history screen can render them without extra calls.
# feature_importances_json is empty when rule-based fallback was used.
# ─────────────────────────────────────────────────────────────────────────────
class LoanRiskSnapshotSerializer(serializers.ModelSerializer):
    loanMemberId = serializers.SerializerMethodField()
    memberName = serializers.SerializerMethodField()
    loanAmount = serializers.SerializerMethodField()
    
    class Meta:
        model = LoanRiskSnapshot
        fields = ['id', 'loan', 'loanMemberId', 'memberName', 'loanAmount', 'default_probability', 
                  'risk_level', 'red_flags', 'feature_importances_json', 'calculated_at']
        read_only_fields = ['id', 'calculated_at']
    
    def get_loanMemberId(self, obj):
        return obj.loan.member.id
    
    def get_memberName(self, obj):
        return obj.loan.member.get_full_name() or obj.loan.member.username
    
    def get_loanAmount(self, obj):
        return obj.loan.amount
