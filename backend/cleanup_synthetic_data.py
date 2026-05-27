#!/usr/bin/env python
"""
Clean up synthetic data from database - removes all synthetic members and their associated data
"""
import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mukando_system.settings')
django.setup()

from mukando_app.models import User, MemberCreditScore, LoanRiskSnapshot, Contribution, Loan, LoanRepayment

print('\n' + '='*70)
print('CLEANING UP SYNTHETIC DATA FROM DATABASE')
print('='*70 + '\n')

# Find and delete synthetic members
synthetic_members = User.objects.filter(username__startswith='member_', role='member')
print(f'Found {synthetic_members.count()} synthetic members to delete...')

member_ids = list(synthetic_members.values_list('id', flat=True))

# Delete associated data
if member_ids:
    # Delete credit score snapshots
    score_count = MemberCreditScore.objects.filter(member_id__in=member_ids).delete()[0]
    print(f'  ✓ Deleted {score_count} credit score snapshots')
    
    # Delete loan risk snapshots for loans owned by synthetic members
    loan_ids = Loan.objects.filter(member_id__in=member_ids).values_list('id', flat=True)
    risk_count = LoanRiskSnapshot.objects.filter(loan_id__in=loan_ids).delete()[0]
    print(f'  ✓ Deleted {risk_count} risk prediction snapshots')
    
    # Delete loan repayments
    repay_count = LoanRepayment.objects.filter(loan_id__in=loan_ids).delete()[0]
    print(f'  ✓ Deleted {repay_count} loan repayments')
    
    # Delete loans
    loan_count = Loan.objects.filter(member_id__in=member_ids).delete()[0]
    print(f'  ✓ Deleted {loan_count} loans')
    
    # Delete contributions
    contrib_count = Contribution.objects.filter(member_id__in=member_ids).delete()[0]
    print(f'  ✓ Deleted {contrib_count} contributions')
    
    # Delete members
    member_count = synthetic_members.delete()[0]
    print(f'  ✓ Deleted {member_count} synthetic members')

print('\n' + '='*70)
print('DATABASE CLEANUP COMPLETE')
print('='*70)
print('✓ System database is now clean (only real members remain)')
print('✓ Use CSV files for synthetic ML training data\n')
