from rest_framework import serializers
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer
from .models import User, MukandoGroup, Contribution, Loan, LoanRepayment, InvestmentRecord, Notification, ShareDistribution


# Keep API field names aligned with existing mobile app contract.
class GroupSettingsSerializer(serializers.ModelSerializer):
    groupName = serializers.CharField(source='name')
    contributionAmount = serializers.DecimalField(source='contribution_amount', max_digits=10, decimal_places=2)
    contributionCycle = serializers.CharField(source='contribution_cycle')
    interestRate = serializers.DecimalField(source='interest_rate', max_digits=5, decimal_places=2)

    class Meta:
        model = MukandoGroup
        fields = ['groupName', 'contributionAmount', 'contributionCycle', 'interestRate']

class CustomTokenObtainPairSerializer(TokenObtainPairSerializer):
    def validate(self, attrs):
        # Allow login by email while still satisfying SimpleJWT's username expectation.
        identifier = attrs.get('username') or attrs.get('email')
        if identifier and '@' in identifier and not attrs.get('username'):
            user = User.objects.filter(email__iexact=identifier).first()
            if user:
                attrs['username'] = user.username
        return super().validate(attrs)

    @classmethod
    def get_token(cls, user):
        # Include role/status claims so the client can gate UI immediately after login.
        token = super().get_token(user)
        token['name'] = user.get_full_name()
        token['role'] = user.role
        token['status'] = user.status
        return token

class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ['id', 'username', 'email', 'first_name', 'last_name', 'phone', 'national_id', 'role', 'status', 'date_joined_group']

class UserRegistrationSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, min_length=6)
    class Meta:
        model = User
        fields = ['username', 'email', 'first_name', 'last_name', 'password', 'phone', 'national_id']
    def create(self, validated_data):
        # Bootstrap rule: first registered account becomes system admin.
        is_first_user = User.objects.count() == 0
        validated_data.setdefault('username', validated_data['email'])
        user = User.objects.create_user(**validated_data)
        if is_first_user:
            user.role = 'admin'
            user.is_staff = True
            user.is_superuser = True
            user.save()
        return user

class ContributionSerializer(serializers.ModelSerializer):
    member_name = serializers.SerializerMethodField()
    def get_member_name(self, obj): return obj.member.get_full_name()
    class Meta:
        model = Contribution
        fields = '__all__'
        read_only_fields = ['member', 'group', 'payment_date', 'receipt_number']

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

class InvestmentRecordSerializer(serializers.ModelSerializer):
    entered_by_name = serializers.SerializerMethodField()
    def get_entered_by_name(self, obj): return obj.entered_by.get_full_name() if obj.entered_by else ''

    start_date = serializers.DateField(required=False)

    class Meta:
        model = InvestmentRecord
        fields = '__all__'
        read_only_fields = ['group', 'entered_by', 'entered_date', 'status', 'completed_date', 'actual_profit', 'actual_revenue', 'actual_expenses']

class InvestmentCompleteSerializer(serializers.Serializer):
    actual_revenue = serializers.DecimalField(max_digits=12, decimal_places=2)
    actual_expenses = serializers.DecimalField(max_digits=12, decimal_places=2)
    completion_notes = serializers.CharField(required=False, allow_blank=True)

class NotificationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Notification
        fields = '__all__'

class ShareDistributionSerializer(serializers.ModelSerializer):
    member_name = serializers.SerializerMethodField()

    class Meta:
        model = ShareDistribution
        fields = ['id', 'member', 'member_name', 'share_amount', 'loan_repaid_from_share', 'net_received', 'distributed_date', 'notes']
        read_only_fields = ['id', 'distributed_date']

    def get_member_name(self, obj):
        return obj.member.get_full_name() or obj.member.username
