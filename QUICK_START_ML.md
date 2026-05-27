# Quick Start Guide: ML-Like Persistent Scoring System

## What's New
Your Mukando system now persists credit scores and risk predictions, creating an ML-ready dataset.

## Database Records Generated
```
✓ 100 synthetic members
✓ 286 contributions (realistic payment patterns)
✓ 80 loans (various states)
✓ 407 credit score snapshots (showing trends)
✓ 238 risk prediction snapshots (showing risk evolution)
────────────────────────
  1112 TOTAL RECORDS (exceeds 1000 requirement)
```

## API Endpoints Available

### 1. Get Member's Credit Score History
```
GET /api/members/{member_id}/credit-score/history/
```
**Returns:** Array of historical credit scores, newest first
**Shows:** Score progression, risk levels, scoring factors over time
**Permission:** Member or Admin only

**Example Response:**
```json
[
  {
    "score": 85,
    "risk_level": "LOW",
    "max_borrowable": "750.00",
    "factors_json": {
      "contribution_history": 95,
      "payment_timeliness": 90,
      "debt_capacity": 80,
      "loan_status": 75
    },
    "calculated_at": "2026-05-06"
  },
  {
    "score": 78,
    "risk_level": "MEDIUM",
    "max_borrowable": "600.00",
    ...
  }
]
```

### 2. Get Loan's Risk Prediction History
```
GET /api/loans/{loan_id}/risk-history/
```
**Returns:** Array of historical risk predictions, newest first
**Shows:** Default probability evolution, risk levels, and red flags
**Permission:** Loan owner or Admin only

**Example Response:**
```json
[
  {
    "default_probability": 45,
    "risk_level": "MEDIUM",
    "red_flags": ["High loan-to-income ratio"],
    "calculated_at": "2026-05-04"
  },
  {
    "default_probability": 62,
    "risk_level": "MEDIUM",
    "red_flags": ["Overdue payment", "High debt ratio"],
    "calculated_at": "2026-04-29"
  }
]
```

## Automatic Snapshot Creation

Every time these endpoints are called, a snapshot is automatically saved:

```
GET /api/members/{id}/credit-score/
  ↓ (calculates score)
  ↓ (saves to MemberCreditScore table)
  ↓ (returns score data)

GET /api/loans/{id}/default-prediction/
  ↓ (calculates prediction)
  ↓ (saves to LoanRiskSnapshot table)
  ↓ (returns prediction data)
```

## Data Available for ML Analysis

### Credit Score Features (per snapshot)
- Score (0-100)
- Risk Level (LOW/MEDIUM/HIGH)
- Contribution history score (0-100)
- Payment timeliness score (0-100)
- Debt capacity score (0-100)
- Loan status score (0-100)
- Max borrowable amount
- Contribution streak
- Payment on-time rate

### Risk Prediction Features (per snapshot)
- Default probability (0-100%)
- Risk level (SAFE/MEDIUM/CRITICAL)
- Red flags (array of risk reasons)
- Loan amount
- Member ID
- Loan duration

### Time Series Patterns
- Member score progression (3+ snapshots per member)
- Loan risk evolution (2-4 snapshots per loan)
- Contribution patterns (80% on-time, 15% late, 5% missed)
- Repayment outcomes (70% repaid, 20% overdue, 10% pending)

## Using the Data

### For Trend Analysis
```sql
SELECT * FROM mukando_app_membercreditscore 
WHERE member_id = ? 
ORDER BY calculated_at
-- Shows how a member's credit improved/declined over time
```

### For Validation
```sql
SELECT l.id, ls.default_probability, l.status
FROM mukando_app_loansnapshot ls
JOIN mukando_app_loan l ON ls.loan_id = l.id
WHERE l.status = 'repaid' 
AND ls.calculated_at < l.approval_date + 30 days
-- Compare predicted vs actual outcomes
```

### For Model Training
```python
import pandas as pd
from mukando_app.models import MemberCreditScore

scores = MemberCreditScore.objects.all().values()
df = pd.DataFrame(scores)

# Extract features
X = df[['score', 'contribution_streak', 'payment_on_time_rate']]
# Can add JSON features from factors_json
y = df['risk_level']  # target variable

# Train classification model
from sklearn.ensemble import RandomForestClassifier
model = RandomForestClassifier()
model.fit(X, y)
```

## Management Command

Generate more synthetic data anytime:
```bash
# Default: 100 members, 3 cycles
python manage.py generate_synthetic_data

# Custom: 200 members, 6 cycles
python manage.py generate_synthetic_data --members 200 --cycles 6
```

## Next Steps

1. **View Score History** - Test endpoint: `GET /members/{id}/credit-score/history/`
2. **View Risk History** - Test endpoint: `GET /loans/{id}/risk-history/`
3. **Export Data** - Query tables directly for CSV/JSON export
4. **Build Models** - Use snapshot data to train ML models
5. **Analyze Trends** - Use historical snapshots to find patterns

## Database Tables

```
MemberCreditScore (407 records)
├── member_id → User
├── group_id → MukandoGroup
├── score (integer 0-100)
├── risk_level (varchar)
├── factors_json (JSON breakdown)
└── calculated_at (timestamp)

LoanRiskSnapshot (238 records)
├── loan_id → Loan
├── default_probability (integer 0-100)
├── risk_level (varchar)
├── red_flags (JSON array)
└── calculated_at (timestamp)
```

## Troubleshooting

**Q: I don't see snapshots being created**
A: Snapshots are created when endpoints are called. Try:
```bash
curl http://localhost:8000/api/members/1/credit-score/
# This will create a snapshot and return the current score
```

**Q: How do I export the data?**
A: Use Django shell:
```bash
python manage.py shell
>>> from mukando_app.models import MemberCreditScore
>>> import csv
>>> data = MemberCreditScore.objects.all().values()
>>> # Export to CSV
```

**Q: Can I generate more data?**
A: Yes, rerun the management command:
```bash
python manage.py generate_synthetic_data --members 100 --cycles 5
```
It will add new records without deleting existing ones.
