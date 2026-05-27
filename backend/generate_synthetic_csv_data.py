#!/usr/bin/env python
"""
Generate synthetic ML training data as CSV files
For use with machine learning models - NOT for database population
"""
import os
import csv
import random
from datetime import date, timedelta
from decimal import Decimal

# Output directory for CSV files
OUTPUT_DIR = 'synthetic_data'
os.makedirs(OUTPUT_DIR, exist_ok=True)

print('\n' + '='*70)
print('GENERATING SYNTHETIC ML TRAINING DATA (CSV FILES)')
print('='*70 + '\n')

# Set random seed for reproducibility
random.seed(42)

# Configuration
NUM_MEMBERS = 200
NUM_CYCLES = 5
START_DATE = date.today() - timedelta(days=150)
DEFAULT_RATE = 0.10  # 10% of loans will default

print(f'Configuration:')
print(f'  Members: {NUM_MEMBERS}')
print(f'  Contribution Cycles: {NUM_CYCLES}')
print(f'  Start Date: {START_DATE}')
print(f'  Expected Default Rate: {DEFAULT_RATE:.0%}')
print(f'  Output Directory: {OUTPUT_DIR}\n')

# ============================================================================
# 1. Generate Synthetic Members CSV
# ============================================================================
print('1. Generating synthetic members...')

members_data = []
for i in range(NUM_MEMBERS):
    member_id = i + 1
    # Create member profiles with varying characteristics
    contribution_consistency = random.choice(['HIGH', 'MEDIUM', 'LOW'])  # Will affect missing rates
    payment_pattern = random.choice(['ON_TIME', 'SOMETIMES_LATE', 'OFTEN_LATE'])
    
    members_data.append({
        'member_id': member_id,
        'member_name': f'Synthetic Member {i+1}',
        'initial_contribution_history': random.randint(1, 24),  # Months of history
        'age_group': random.choice(['18-25', '26-35', '36-45', '45-55', '55+']),
        'occupation': random.choice(['Farmer', 'Trader', 'Salaried', 'Business Owner', 'Casual Laborer']),
        'contribution_consistency': contribution_consistency,
        'payment_pattern': payment_pattern,
        'primary_income': random.randint(100, 2000),
    })

with open(f'{OUTPUT_DIR}/synthetic_members.csv', 'w', newline='') as f:
    writer = csv.DictWriter(f, fieldnames=members_data[0].keys())
    writer.writeheader()
    writer.writerows(members_data)

print(f'  ✓ Created {len(members_data)} synthetic member profiles')

# ============================================================================
# 2. Generate Synthetic Contributions CSV
# ============================================================================
print('2. Generating synthetic contributions...')

contributions_data = []
contribution_id = 1

for cycle in range(NUM_CYCLES):
    cycle_date = START_DATE + timedelta(days=30 * cycle)
    
    for member in members_data:
        member_id = member['member_id']
        consistency = member['contribution_consistency']
        
        # Determine if member contributes this cycle
        if consistency == 'HIGH':
            miss_probability = 0.05
        elif consistency == 'MEDIUM':
            miss_probability = 0.15
        else:  # LOW
            miss_probability = 0.30
        
        if random.random() > miss_probability:
            # Member contributes (but might be late)
            payment_pattern = member['payment_pattern']
            
            if payment_pattern == 'ON_TIME':
                late_probability = 0.05
            elif payment_pattern == 'SOMETIMES_LATE':
                late_probability = 0.40
            else:  # OFTEN_LATE
                late_probability = 0.70
            
            if random.random() < late_probability:
                # Late payment
                days_late = random.randint(5, 20)
                payment_date = cycle_date + timedelta(days=days_late)
                status = 'LATE'
            else:
                # On-time payment
                payment_date = cycle_date
                status = 'COMPLETED'
            
            contributions_data.append({
                'contribution_id': contribution_id,
                'member_id': member_id,
                'cycle': cycle + 1,
                'amount': 100.00,
                'expected_date': cycle_date,
                'payment_date': payment_date,
                'days_late': (payment_date - cycle_date).days,
                'status': status,
            })
            contribution_id += 1

with open(f'{OUTPUT_DIR}/synthetic_contributions.csv', 'w', newline='') as f:
    writer = csv.DictWriter(f, fieldnames=contributions_data[0].keys())
    writer.writeheader()
    writer.writerows(contributions_data)

print(f'  ✓ Created {len(contributions_data)} contribution records')

# ============================================================================
# 3. Generate Synthetic Credit Scores CSV
# ============================================================================
print('3. Generating synthetic credit score snapshots...')

credit_scores_data = []
score_id = 1

for cycle in range(NUM_CYCLES):
    cycle_date = START_DATE + timedelta(days=30 * cycle)
    
    for member in members_data:
        member_id = member['member_id']
        
        # Calculate contribution history score
        member_contributions = [c for c in contributions_data 
                               if c['member_id'] == member_id and c['cycle'] <= cycle + 1]
        if member_contributions:
            completed = len([c for c in member_contributions if c['status'] in ['COMPLETED', 'LATE']])
            contribution_score = min(100, (completed / len(member_contributions)) * 100)
        else:
            contribution_score = 0
        
        # Payment timeliness score (based on pattern)
        if member['payment_pattern'] == 'ON_TIME':
            timeliness_score = random.randint(85, 100)
        elif member['payment_pattern'] == 'SOMETIMES_LATE':
            timeliness_score = random.randint(60, 80)
        else:
            timeliness_score = random.randint(40, 60)
        
        # Debt capacity score (based on income and existing debt)
        debt_capacity_score = random.randint(50, 100)
        
        # Loan status score (based on cycle - improves as member repays)
        loan_status_score = min(100, 60 + (cycle * 10))
        
        # Weighted score
        score = int(
            (contribution_score * 0.4) +
            (timeliness_score * 0.3) +
            (debt_capacity_score * 0.2) +
            (loan_status_score * 0.1)
        )
        
        risk_level = 'LOW' if score >= 80 else 'MEDIUM' if score >= 60 else 'HIGH'
        max_borrowable = min(1000, (score / 100) * 800)
        
        credit_scores_data.append({
            'score_id': score_id,
            'member_id': member_id,
            'cycle': cycle + 1,
            'score': score,
            'risk_level': risk_level,
            'max_borrowable': round(max_borrowable, 2),
            'contribution_history_score': int(contribution_score),
            'payment_timeliness_score': timeliness_score,
            'debt_capacity_score': debt_capacity_score,
            'loan_status_score': loan_status_score,
            'calculated_date': cycle_date,
        })
        score_id += 1

with open(f'{OUTPUT_DIR}/synthetic_credit_scores.csv', 'w', newline='') as f:
    writer = csv.DictWriter(f, fieldnames=credit_scores_data[0].keys())
    writer.writeheader()
    writer.writerows(credit_scores_data)

print(f'  ✓ Created {len(credit_scores_data)} credit score snapshots')

# ============================================================================
# 4. Generate Synthetic Loans CSV
# ============================================================================
print('4. Generating synthetic loans with outcomes...')

loans_data = []
loan_id = 1

for cycle in range(NUM_CYCLES):
    cycle_date = START_DATE + timedelta(days=30 * cycle)
    
    # 20% of members get loans per cycle
    for member in random.sample(members_data, max(1, NUM_MEMBERS // 5)):
        member_id = member['member_id']
        
        # Get member's current credit score
        member_scores = [s for s in credit_scores_data if s['member_id'] == member_id and s['cycle'] == cycle + 1]
        current_score = member_scores[0]['score'] if member_scores else 50
        
        loan_amount = random.randint(200, 1000)
        duration_days = random.randint(30, 180)
        due_date = cycle_date + timedelta(days=duration_days)
        
        # Loan status depends on member's credit score
        if current_score >= 80:
            repayment_probability = 0.99
        elif current_score >= 70:
            repayment_probability = 0.95
        elif current_score >= 60:
            repayment_probability = 0.85
        elif current_score >= 50:
            repayment_probability = 0.70
        else:
            repayment_probability = 0.50
        
        # Determine outcome
        if random.random() < repayment_probability:
            status = 'REPAID'
            # Repaid loans complete before due date
            repaid_date = due_date - timedelta(days=random.randint(0, 20))
            days_overdue = 0
            actually_defaulted = 0
        else:
            # Loan defaults - mark as overdue past grace period
            status = 'OVERDUE'
            repaid_date = None
            # Default is marked after 30+ days overdue
            days_overdue = random.randint(35, 120)
            actually_defaulted = 1
        
        interest_rate = 10.0
        late_penalty_rate = 2.0
        
        total_interest = (Decimal(str(loan_amount)) * Decimal(str(interest_rate)) / Decimal('100')).quantize(Decimal('0.01'))
        if days_overdue > 0:
            penalty = (Decimal(str(loan_amount)) * Decimal(str(late_penalty_rate)) / Decimal('100')).quantize(Decimal('0.01'))
        else:
            penalty = Decimal('0')
        
        total_repayable = Decimal(str(loan_amount)) + total_interest + penalty
        
        loans_data.append({
            'loan_id': loan_id,
            'member_id': member_id,
            'cycle': cycle + 1,
            'loan_amount': loan_amount,
            'interest_rate': interest_rate,
            'late_penalty_rate': late_penalty_rate,
            'duration_days': duration_days,
            'approval_date': cycle_date,
            'due_date': due_date,
            'repaid_date': repaid_date,
            'total_interest': float(total_interest),
            'late_penalty': float(penalty),
            'total_repayable': float(total_repayable),
            'status': status,
            'days_overdue': days_overdue,
            'actually_defaulted': actually_defaulted,
            'member_credit_score': current_score,
        })
        loan_id += 1

with open(f'{OUTPUT_DIR}/synthetic_loans.csv', 'w', newline='') as f:
    writer = csv.DictWriter(f, fieldnames=loans_data[0].keys())
    writer.writeheader()
    writer.writerows(loans_data)

print(f'  ✓ Created {len(loans_data)} loan records with outcomes')

# ============================================================================
# 5. Generate Synthetic Risk Predictions CSV
# ============================================================================
print('5. Generating synthetic risk predictions with actual outcomes...')

risk_predictions_data = []
prediction_id = 1

for loan in loans_data:
    loan_id = loan['loan_id']
    member_id = loan['member_id']
    
    # Create 2-4 risk predictions per loan showing evolution
    num_predictions = random.randint(2, 4)
    
    for pred_idx in range(num_predictions):
        # Risk prediction date (between approval and outcome)
        if loan['repaid_date']:
            end_date = loan['repaid_date']
        elif loan['days_overdue'] > 0:
            end_date = date.today()
        else:
            end_date = date.today()
        
        # Spread predictions over the loan period
        days_into_loan = (pred_idx / num_predictions) * (end_date - loan['approval_date']).days
        prediction_date = loan['approval_date'] + timedelta(days=days_into_loan)
        
        # Risk factors
        member = next(m for m in members_data if m['member_id'] == member_id)
        base_probability = 100 - loan['member_credit_score']
        
        # Amount risk
        if loan['loan_amount'] > 800:
            amount_risk = 25
        elif loan['loan_amount'] > 500:
            amount_risk = 15
        else:
            amount_risk = 5
        
        # Duration risk
        duration_risk = (loan['duration_days'] / 180) * 20
        
        # Accumulating risk as due date approaches
        days_until_due = (loan['due_date'] - prediction_date).days
        if days_until_due < 0:
            overdue_risk = min(50, abs(days_until_due) / 10)
        else:
            overdue_risk = 0
        
        # Calculate probability
        default_probability = int(min(100, max(0, 
            base_probability + amount_risk + duration_risk + overdue_risk + random.randint(-10, 10)
        )))
        
        risk_level = 'CRITICAL' if default_probability >= 80 else 'MEDIUM' if default_probability >= 35 else 'SAFE'
        
        risk_predictions_data.append({
            'prediction_id': prediction_id,
            'loan_id': loan_id,
            'member_id': member_id,
            'prediction_date': prediction_date,
            'default_probability': default_probability,
            'risk_level': risk_level,
            'member_credit_score': loan['member_credit_score'],
            'loan_amount': loan['loan_amount'],
            'duration_days': loan['duration_days'],
            'days_until_due': days_until_due,
            'actual_outcome': loan['actually_defaulted'],
            'prediction_accurate': 'YES' if (default_probability >= 50) == loan['actually_defaulted'] else 'NO',
        })
        prediction_id += 1

with open(f'{OUTPUT_DIR}/synthetic_loan_risks.csv', 'w', newline='') as f:
    writer = csv.DictWriter(f, fieldnames=risk_predictions_data[0].keys())
    writer.writeheader()
    writer.writerows(risk_predictions_data)

print(f'  ✓ Created {len(risk_predictions_data)} risk prediction snapshots')

# ============================================================================
# Print Summary
# ============================================================================
total_records = (len(members_data) + len(contributions_data) + len(credit_scores_data) + 
                 len(loans_data) + len(risk_predictions_data))

print('\n' + '='*70)
print('SYNTHETIC DATA GENERATION COMPLETE')
print('='*70)
print(f'\nCSV Files Generated in "{OUTPUT_DIR}/" directory:')
print(f'  1. synthetic_members.csv ({len(members_data)} records)')
print(f'  2. synthetic_contributions.csv ({len(contributions_data)} records)')
print(f'  3. synthetic_credit_scores.csv ({len(credit_scores_data)} records)')
print(f'  4. synthetic_loans.csv ({len(loans_data)} records, {sum(1 for l in loans_data if l["actually_defaulted"] == 1)} defaults)')
print(f'  5. synthetic_loan_risks.csv ({len(risk_predictions_data)} records)')
print(f'\n  TOTAL: {total_records} synthetic records for ML training')
print(f'  Default Rate: {sum(1 for l in loans_data if l["actually_defaulted"] == 1) / max(len(loans_data), 1) * 100:.1f}%')
print('='*70)
print('\nUsage:')
print('  1. Use these CSV files for ML model training')
print('  2. Load with: pd.read_csv("synthetic_data/synthetic_credit_scores.csv")')
print('  3. See "train_ml_models.py" for example training code')
print('='*70 + '\n')
