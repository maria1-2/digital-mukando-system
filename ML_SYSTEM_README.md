# ML-Like Persistent Scoring System Implementation

## Overview
The Mukando loan management system has been transformed into an ML-like system with persistent score history and risk snapshots. This enables historical trend analysis, predictive modeling, and data-driven decision making.

## What Was Implemented

### 1. **New Database Models** (in `models.py`)

#### MemberCreditScore
Stores persistent snapshots of member credit scores for historical analysis.
- **Fields:**
  - `member` (ForeignKey to User)
  - `group` (ForeignKey to MukandoGroup)
  - `score` (0-100 integer)
  - `risk_level` (LOW/MEDIUM/HIGH)
  - `max_borrowable` (decimal)
  - `contribution_streak` (integer)
  - `payment_on_time_rate` (percentage)
  - `factors_json` (stores score breakdown: contribution_history, payment_timeliness, debt_capacity, loan_status)
  - `calculated_at` (timestamp)

#### LoanRiskSnapshot
Stores persistent snapshots of loan default risk predictions.
- **Fields:**
  - `loan` (ForeignKey to Loan)
  - `default_probability` (0-100%)
  - `risk_level` (SAFE/MEDIUM/CRITICAL)
  - `red_flags` (JSON array of risk reason strings)
  - `calculated_at` (timestamp)

### 2. **New API Serializers** (in `serializers.py`)

- `MemberCreditScoreHistorySerializer`: Serializes historical credit scores with member info
- `LoanRiskSnapshotSerializer`: Serializes risk prediction snapshots with loan details

### 3. **New API Endpoints** (in `urls.py` and `views.py`)

#### `/members/<id>/credit-score/history/`
**GET** - Retrieve all historical credit scores for a member
- Returns up to 100 most recent snapshots
- Includes score progression, risk levels, and scoring factors
- Protected: Only member themselves or admin can view
- **Response:** Array of credit score snapshots with timestamp progression

#### `/loans/<id>/risk-history/`
**GET** - Retrieve all historical risk predictions for a loan
- Returns up to 100 most recent snapshots
- Shows risk probability evolution and red flags over time
- Protected: Only loan owner or admin can view
- **Response:** Array of risk snapshots showing probability/risk level evolution

### 4. **Automatic Snapshot Persistence**

Views updated to automatically persist snapshots when scores are calculated:
- `MemberCreditScoreView.get()` now saves snapshots via `_save_member_credit_score_snapshot()`
- `LoanDefaultPredictionView.get()` now saves snapshots via `_save_loan_risk_snapshot()`

**Helper Functions:**
- `_save_member_credit_score_snapshot()`: Persists credit score to MemberCreditScore model
- `_save_loan_risk_snapshot()`: Persists risk prediction to LoanRiskSnapshot model

### 5. **Synthetic Data Generation** (Management Command)

**Command:** `python manage.py generate_synthetic_data [--members N] [--cycles N]`

Generates realistic ML training data with 1112+ records:
- **100 Synthetic Members** with varying profiles
- **286 Contributions** (80% on-time, 15% late, 5% missed)
- **80 Loans** in different states (70% repaid, 20% overdue, 10% active)
- **407 Credit Score Snapshots** showing score progression over 3 cycles
- **238 Risk Prediction Snapshots** tracking loan risk evolution

**Data Characteristics:**
- Realistic payment patterns (80% on-time contribution rate)
- Score progression (typically improving over time as members build history)
- Risk evolution (risk changing as loan due dates approach)
- Diverse score levels (LOW, MEDIUM, HIGH risk distributions)

## How It Works

### Credit Score Snapshot Lifecycle
1. Mobile app requests member's credit score: `GET /members/{id}/credit-score/`
2. Backend calculates score using weighted factors (contribution 40%, timeliness 30%, debt capacity 20%, loan status 10%)
3. Score snapshot automatically saved to `MemberCreditScore` table with timestamp
4. Historical snapshots retrievable via: `GET /members/{id}/credit-score/history/`

### Loan Risk Snapshot Lifecycle
1. Mobile app requests loan's risk prediction: `GET /loans/{id}/default-prediction/`
2. Backend calculates probability using 6 risk signals (member profile, loan amount, overdue status, etc.)
3. Risk snapshot automatically saved to `LoanRiskSnapshot` table with timestamp
4. Historical snapshots retrievable via: `GET /loans/{id}/risk-history/`

## ML Ready Features

The persistent snapshot system enables:

### 1. **Time Series Analysis**
- Track member credit score trends over time
- Analyze how risk predictions change as due dates approach
- Identify patterns in score improvement/decline

### 2. **Predictive Modeling**
- Export snapshots to CSV/JSON for ML model training
- Train models on historical score factors to predict future defaults
- Use risk factors as features for gradient boosting, random forests, etc.

### 3. **Validation & Backtesting**
- Compare predicted risk at snapshot time with actual loan outcome
- Measure prediction accuracy and calibration
- Improve scoring algorithms based on historical accuracy

### 4. **Anomaly Detection**
- Identify members with unusual score patterns
- Detect sudden risk increases
- Flag potential fraud or financial distress

## Database Schema

```
MemberCreditScore
├── id (PK)
├── member_id (FK → User)
├── group_id (FK → MukandoGroup)
├── score (0-100)
├── risk_level (LOW/MEDIUM/HIGH)
├── max_borrowable (decimal)
├── contribution_streak (int)
├── payment_on_time_rate (decimal)
├── factors_json (JSON breakdown)
└── calculated_at (timestamp)

LoanRiskSnapshot
├── id (PK)
├── loan_id (FK → Loan)
├── default_probability (0-100%)
├── risk_level (SAFE/MEDIUM/CRITICAL)
├── red_flags (JSON array)
└── calculated_at (timestamp)
```

## Testing

Run validation script to verify:
```bash
python validate_synthetic_data.py
python test_ml_system.py
```

Current Status: **✓ All Tests Passed**
- 1112 synthetic records generated
- Models, serializers, and endpoints functional
- Score persistence working
- Risk prediction persistence working
- Historical data retrievable via API

## Next Steps (Optional)

1. **Frontend Enhancement**: Display credit score trends on member profile
2. **ML Model Export**: Create endpoint to export snapshots for model training
3. **Analytics Dashboard**: Show score distributions, default rates, trends
4. **Automated Retraining**: Schedule periodic model retraining using latest snapshots
5. **Trend Visualization**: Add sparklines/charts showing score/risk evolution

## API Response Examples

### Credit Score History
```json
[
  {
    "id": 1,
    "member": 101,
    "memberName": "Member Name",
    "group": 1,
    "groupName": "Mukando Savings Group",
    "score": 78,
    "risk_level": "MEDIUM",
    "max_borrowable": "500.00",
    "contribution_streak": 3,
    "payment_on_time_rate": "85.00",
    "factors_json": {
      "contribution_history": 90,
      "payment_timeliness": 85,
      "debt_capacity": 75,
      "loan_status": 70
    },
    "calculated_at": "2026-05-06T12:15:49Z"
  }
]
```

### Risk History
```json
[
  {
    "id": 1,
    "loan": 82,
    "loanMemberId": 101,
    "memberName": "Member Name",
    "loanAmount": "500.00",
    "default_probability": 57,
    "risk_level": "MEDIUM",
    "red_flags": [
      "Member has history of late payments",
      "Loan amount exceeds recommended limit"
    ],
    "calculated_at": "2026-05-06T12:15:49Z"
  }
]
```
