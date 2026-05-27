#!/usr/bin/env python
import os
import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mukando_system.settings')
django.setup()

from mukando_app.models import MemberCreditScore, LoanRiskSnapshot, User, Loan, Contribution

print('=== SYNTHETIC DATA VALIDATION ===\n')

# Count records
total_members = User.objects.filter(role='member').count()
total_scores = MemberCreditScore.objects.count()
total_risks = LoanRiskSnapshot.objects.count()
total_contributions = Contribution.objects.count()
total_loans = Loan.objects.count()

print(f'Total Members: {total_members}')
print(f'Total Contributions: {total_contributions}')
print(f'Total Loans: {total_loans}')
print(f'Credit Score Snapshots: {total_scores}')
print(f'Loan Risk Snapshots: {total_risks}')
print(f'TOTAL RECORDS: {total_members + total_contributions + total_loans + total_scores + total_risks}\n')

# Show latest credit scores
print('=== LATEST 5 CREDIT SCORES ===')
scores = MemberCreditScore.objects.order_by('-calculated_at')[:5]
for score in scores:
    print(f'Member: {score.member.get_full_name()}, Score: {score.score}, Risk: {score.risk_level}, Date: {score.calculated_at}')

print('\n=== LATEST 5 RISK PREDICTIONS ===')
risks = LoanRiskSnapshot.objects.order_by('-calculated_at')[:5]
for risk in risks:
    print(f'Loan ID: {risk.loan.id}, Member: {risk.loan.member.get_full_name()}, Probability: {risk.default_probability}%, Risk: {risk.risk_level}')

# Show score progression for one member
print('\n=== SCORE PROGRESSION EXAMPLE (First Member) ===')
first_member = User.objects.filter(role='member').first()
if first_member:
    member_scores = MemberCreditScore.objects.filter(member=first_member).order_by('calculated_at')
    print(f'Member: {first_member.get_full_name()}')
    for score in member_scores[:5]:
        print(f'  {score.calculated_at.date()}: Score {score.score} ({score.risk_level}), Max Borrow: ${score.max_borrowable}')

print('\n=== DATA GENERATION COMPLETE ===')
