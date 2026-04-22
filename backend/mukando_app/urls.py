from django.urls import path
from rest_framework_simplejwt.views import TokenRefreshView
from . import views

urlpatterns = [
    # Group settings and auth endpoints.
    path('group-settings/', views.GroupSettingsView.as_view(), name='group-settings'),
    path('auth/login/', views.CustomTokenObtainPairView.as_view(), name='login'),
    path('auth/register/', views.RegisterView.as_view(), name='register'),
    path('auth/token/refresh/', TokenRefreshView.as_view(), name='token_refresh'),
    path('auth/forgot-password/', views.ForgotPasswordView.as_view(), name='forgot-password'),
    path('auth/me/', views.MeView.as_view(), name='me'),

    # Membership and core transactions.
    path('members/', views.MemberListView.as_view(), name='members'),
    path('members/<int:pk>/', views.MemberDetailView.as_view(), name='member-detail'),
    path('contributions/', views.ContributionListCreateView.as_view(), name='contributions'),
    path('loans/', views.LoanListCreateView.as_view(), name='loans'),
    path('loans/<int:pk>/approve/', views.LoanApproveView.as_view(), name='loan-approve'),
    path('loans/<int:pk>/reject/', views.LoanRejectView.as_view(), name='loan-reject'),
    path('loans/<int:pk>/repay/', views.LoanRepayView.as_view(), name='loan-repay'),
    path('loan-repayments/', views.LoanRepaymentListView.as_view(), name='loan-repayments'),
    path('investments/', views.InvestmentListCreateView.as_view(), name='investments'),
    path('investments/<int:pk>/complete/', views.InvestmentCompleteView.as_view(), name='investment-complete'),
    path('notifications/', views.NotificationListView.as_view(), name='notifications'),
    path('notifications/<int:pk>/read/', views.MarkNotificationReadView.as_view(), name='notification-read'),

    # Proceeds cycle calculation, payout execution, and downloadable audit summary.
    path('proceeds/calculate/', views.ProceedsCalculationView.as_view(), name='proceeds-calculate'),
    path('proceeds/distribute/', views.DistributeSharesView.as_view(), name='proceeds-distribute'),
    path('proceeds/summary/pdf/', views.ProceedsCycleSummaryPdfView.as_view(), name='proceeds-summary-pdf'),
    path('share-distributions/', views.ShareDistributionListView.as_view(), name='share-distributions'),
]
