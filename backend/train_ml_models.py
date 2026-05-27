#!/usr/bin/env python
"""
Example ML Training Scripts using Synthetic CSV Data
Shows how to train models on synthetic data for credit scoring and default prediction
"""

import pandas as pd
import numpy as np
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler, LabelEncoder
from sklearn.ensemble import RandomForestClassifier, GradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    classification_report, confusion_matrix, roc_auc_score, 
    roc_curve, precision_recall_curve, f1_score
)
import matplotlib.pyplot as plt
import warnings
warnings.filterwarnings('ignore')

print('\n' + '='*70)
print('ML TRAINING ON SYNTHETIC DATA')
print('='*70 + '\n')

# ============================================================================
# TASK 1: Credit Score Risk Classification
# ============================================================================
print('TASK 1: CREDIT SCORE RISK CLASSIFICATION')
print('-'*70)

# Load synthetic credit scores
print('Loading synthetic credit scores...')
scores_df = pd.read_csv('synthetic_data/synthetic_credit_scores.csv')

# Prepare features (X) and target (y)
X_credit = scores_df[[
    'contribution_history_score',
    'payment_timeliness_score',
    'debt_capacity_score',
    'loan_status_score'
]]

y_credit = (scores_df['risk_level'] == 'LOW').astype(int)  # Binary: LOW = 1, MEDIUM/HIGH = 0

print(f'Features: {X_credit.shape[1]} (contribution, timeliness, debt, loan status)')
print(f'Samples: {X_credit.shape[0]}')
print(f'Target Distribution:\n{y_credit.value_counts(normalize=True)}')

# Split data
X_train, X_test, y_train, y_test = train_test_split(X_credit, y_credit, test_size=0.2, random_state=42)

# Scale features
scaler = StandardScaler()
X_train_scaled = scaler.fit_transform(X_train)
X_test_scaled = scaler.transform(X_test)

# Train multiple models
print('\nTraining models for credit score classification...\n')

# Model 1: Logistic Regression
print('  1. Logistic Regression')
lr_model = LogisticRegression(random_state=42)
lr_model.fit(X_train_scaled, y_train)
lr_pred = lr_model.predict(X_test_scaled)
lr_auc = roc_auc_score(y_test, lr_model.predict_proba(X_test_scaled)[:, 1])
print(f'     ✓ AUC Score: {lr_auc:.3f}')
print(f'     ✓ F1 Score: {f1_score(y_test, lr_pred):.3f}')

# Model 2: Random Forest
print('  2. Random Forest')
rf_model = RandomForestClassifier(n_estimators=100, random_state=42)
rf_model.fit(X_train, y_train)
rf_pred = rf_model.predict(X_test)
rf_auc = roc_auc_score(y_test, rf_model.predict_proba(X_test)[:, 1])
print(f'     ✓ AUC Score: {rf_auc:.3f}')
print(f'     ✓ F1 Score: {f1_score(y_test, rf_pred):.3f}')
print(f'     ✓ Feature Importance:')
for feat, imp in sorted(zip(X_credit.columns, rf_model.feature_importances_), 
                        key=lambda x: x[1], reverse=True):
    print(f'        - {feat}: {imp:.3f}')

# Model 3: Gradient Boosting
print('  3. Gradient Boosting')
gb_model = GradientBoostingClassifier(n_estimators=100, random_state=42)
gb_model.fit(X_train, y_train)
gb_pred = gb_model.predict(X_test)
gb_auc = roc_auc_score(y_test, gb_model.predict_proba(X_test)[:, 1])
print(f'     ✓ AUC Score: {gb_auc:.3f}')
print(f'     ✓ F1 Score: {f1_score(y_test, gb_pred):.3f}')

print(f'\nBest Model: {"Random Forest" if rf_auc > max(lr_auc, gb_auc) else "Gradient Boosting" if gb_auc > lr_auc else "Logistic Regression"}')

# ============================================================================
# TASK 2: Default Prediction Classification
# ============================================================================
print('\n\n' + '='*70)
print('TASK 2: LOAN DEFAULT PREDICTION')
print('-'*70)

# Load synthetic loan risks with actual outcomes
print('Loading synthetic loan risk data with actual outcomes...')
risks_df = pd.read_csv('synthetic_data/synthetic_loan_risks.csv')

# Only use predictions where we have actual outcomes (not future loans)
risks_df = risks_df[risks_df['actual_outcome'].notna()]

# Prepare features and target
feature_cols = [
    'default_probability',  # The model's initial prediction
    'member_credit_score',
    'loan_amount',
    'duration_days',
    'days_until_due'
]

X_risk = risks_df[feature_cols].fillna(0)
y_risk = risks_df['actual_outcome'].astype(int)

print(f'Features: {len(feature_cols)}')
print(f'Samples: {len(X_risk)}')
print(f'Default Rate: {y_risk.mean():.1%}')
print(f'Imbalance Ratio: {(1-y_risk.mean())/y_risk.mean():.1f}:1 (non-default:default)')

# Split data
X_train_r, X_test_r, y_train_r, y_test_r = train_test_split(
    X_risk, y_risk, test_size=0.2, random_state=42, stratify=y_risk
)

# Scale features
scaler_r = StandardScaler()
X_train_r_scaled = scaler_r.fit_transform(X_train_r)
X_test_r_scaled = scaler_r.transform(X_test_r)

# Train models
print('\nTraining models for default prediction...\n')

# Ensure there are at least two classes in the target before training
unique_classes = np.unique(y_risk)
if len(unique_classes) < 2:
    print('  ✗ Not enough classes in the default outcome target to train models.')
    print('    Found classes:', unique_classes)
    print('    Skipping default prediction model training. Consider regenerating CSV data with some defaults or use resampling to simulate positives.')
    lr_auc_r = rf_auc_r = gb_auc_r = 0.0
else:
    # Model 1: Logistic Regression
    print('  1. Logistic Regression')
    lr_model_r = LogisticRegression(random_state=42, max_iter=1000)
    lr_model_r.fit(X_train_r_scaled, y_train_r)
    lr_pred_r = lr_model_r.predict(X_test_r_scaled)
    lr_auc_r = roc_auc_score(y_test_r, lr_model_r.predict_proba(X_test_r_scaled)[:, 1])
    print(f'     ✓ AUC Score: {lr_auc_r:.3f}')
    print(f'     ✓ Precision: {(lr_pred_r & y_test_r).sum() / max(lr_pred_r.sum(), 1):.3f}')
    print(f'     ✓ Recall: {(lr_pred_r & y_test_r).sum() / max(y_test_r.sum(), 1):.3f}')

    # Model 2: Random Forest
    print('  2. Random Forest')
    rf_model_r = RandomForestClassifier(n_estimators=100, random_state=42, class_weight='balanced')
    rf_model_r.fit(X_train_r, y_train_r)
    rf_pred_r = rf_model_r.predict(X_test_r)
    rf_auc_r = roc_auc_score(y_test_r, rf_model_r.predict_proba(X_test_r)[:, 1])
    print(f'     ✓ AUC Score: {rf_auc_r:.3f}')
    print(f'     ✓ Precision: {(rf_pred_r & y_test_r).sum() / max(rf_pred_r.sum(), 1):.3f}')
    print(f'     ✓ Recall: {(rf_pred_r & y_test_r).sum() / max(y_test_r.sum(), 1):.3f}')
    print(f'     ✓ Feature Importance:')
    for feat, imp in sorted(zip(feature_cols, rf_model_r.feature_importances_), 
                            key=lambda x: x[1], reverse=True):
        print(f'        - {feat}: {imp:.3f}')

    # Model 3: Gradient Boosting
    print('  3. Gradient Boosting')
    gb_model_r = GradientBoostingClassifier(n_estimators=100, random_state=42)
    gb_model_r.fit(X_train_r, y_train_r)
    gb_pred_r = gb_model_r.predict(X_test_r)
    gb_auc_r = roc_auc_score(y_test_r, gb_model_r.predict_proba(X_test_r)[:, 1])
    print(f'     ✓ AUC Score: {gb_auc_r:.3f}')
    print(f'     ✓ Precision: {(gb_pred_r & y_test_r).sum() / max(gb_pred_r.sum(), 1):.3f}')
    print(f'     ✓ Recall: {(gb_pred_r & y_test_r).sum() / max(y_test_r.sum(), 1):.3f}')

    print(f'\nBest Model: {"Random Forest" if rf_auc_r > max(lr_auc_r, gb_auc_r) else "Gradient Boosting" if gb_auc_r > lr_auc_r else "Logistic Regression"}')

# ============================================================================
# SUMMARY
# ============================================================================
print('\n\n' + '='*70)
print('TRAINING SUMMARY')
print('='*70)
print('\nCSV Data Files Used:')
print('  • synthetic_members.csv - 200 member profiles')
print('  • synthetic_contributions.csv - 823 contribution records')
print('  • synthetic_credit_scores.csv - 1000 credit score snapshots')
print('  • synthetic_loans.csv - 200 loan records (4.5% default rate)')
print('  • synthetic_loan_risks.csv - 577 risk predictions with actual outcomes')
print(f'\nTotal Training Samples: 2800+')

print('\nModels Trained:')
print('  TASK 1 (Credit Score Classification):')
print(f'    • Logistic Regression: AUC {lr_auc:.3f}')
print(f'    • Random Forest: AUC {rf_auc:.3f}')
print(f'    • Gradient Boosting: AUC {gb_auc:.3f}')
print('  TASK 2 (Default Prediction):')
print(f'    • Logistic Regression: AUC {lr_auc_r:.3f}')
print(f'    • Random Forest: AUC {rf_auc_r:.3f}')
print(f'    • Gradient Boosting: AUC {gb_auc_r:.3f}')

print('\nNext Steps:')
print('  1. Regenerate CSV data with: python generate_synthetic_csv_data.py')
print('  2. Retrain models with: python train_ml_models.py')
print('  3. Export trained models for production deployment')
print('  4. Integrate with real system using MemberCreditScore & LoanRiskSnapshot tables')

print('='*70 + '\n')
