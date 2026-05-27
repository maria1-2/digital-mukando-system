"""
Machine Learning models for Mukando credit risk prediction.
Uses scikit-learn Random Forest (primary) with a rule-based fallback.

Architecture overview:
  1. prepare_training_data()    — Builds the 8-feature training matrix.
  2. train_default_prediction_model() — Trains and persists a Random Forest.
  3. predict_default_probability()    — Inference; falls back to rule-based if
                                        the trained model file is missing.
  4. _predict_default_probability_rule_based() — Deterministic fallback using
                                                 weighted scoring rules.
  5. maybe_schedule_retrain()   — Auto-retrains every RETRAIN_EVERY_N new
                                  fully-repaid loan outcomes so the model
                                  improves as real data accumulates.

Data source strategy:
  - Real DB data is used once REAL_DATA_THRESHOLD (100) labelled outcomes exist.
  - Until then, synthetic CSV files under /synthetic_data/ are used as a stand-in
    so the model is never untrained during early deployment.
"""

import csv
import os
import pickle
import logging
from collections import defaultdict
from decimal import Decimal
from datetime import datetime, timedelta
from typing import Dict, List, Tuple, Optional

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from sklearn.cluster import KMeans
from sklearn.linear_model import LinearRegression
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import roc_auc_score, precision_recall_curve, f1_score, mean_absolute_error, mean_squared_error, r2_score

from django.conf import settings
from .models import MemberCreditScore, LoanRiskSnapshot, Loan, LoanRepayment, Contribution, User

logger = logging.getLogger(__name__)

# ── Filesystem paths for serialized model files ────────────────────────────
# All .pkl files live in backend/ml_models/ so they survive server restarts.
# The directory is created automatically if it doesn't exist.
MODEL_DIR = os.path.join(settings.BASE_DIR, 'ml_models')
DEFAULT_MODEL_PATH = os.path.join(MODEL_DIR, 'default_risk_model.pkl')     # Random Forest + feature names
SCALER_PATH = os.path.join(MODEL_DIR, 'feature_scaler.pkl')                # StandardScaler fitted on training data
DELAY_MODEL_PATH = os.path.join(MODEL_DIR, 'repayment_delay_model.pkl')    # Regressor for delay days
DELAY_SCALER_PATH = os.path.join(MODEL_DIR, 'repayment_delay_scaler.pkl')
CASHFLOW_MODEL_PATH = os.path.join(MODEL_DIR, 'cashflow_forecast_model.pkl')
CASHFLOW_SCALER_PATH = os.path.join(MODEL_DIR, 'cashflow_forecast_scaler.pkl')
SEGMENTATION_MODEL_PATH = os.path.join(MODEL_DIR, 'member_segmentation_model.pkl')  # KMeans clusters
SEGMENTATION_SCALER_PATH = os.path.join(MODEL_DIR, 'member_segmentation_scaler.pkl')

os.makedirs(MODEL_DIR, exist_ok=True)

# Sentinel file written after each retrain; stores the count of repaid loans
# at the time of the last retrain so maybe_schedule_retrain() knows when to run again.
RETRAIN_SENTINEL_PATH = os.path.join(MODEL_DIR, 'retrain_sentinel.txt')

# Feature order must match exactly between training and inference.
# Changing this list requires retraining the model from scratch.
DEFAULT_FEATURE_NAMES = [
    'contribution_history',      # 0-100: % of expected contributions made
    'payment_timeliness',        # 0-100: % of loans repaid on time
    'debt_capacity',             # 0-100: inverse of debt-to-contribution ratio
    'loan_status',               # 0-100: penalty for overdue/penalised loans
    'affordability_ratio',       # loan_amount / max_borrowable (>1 = overextended)
    'repaid_loans_count',        # historical count of fully repaid loans
    'days_since_last_contribution',  # recency of saving habit (capped at 365)
    'days_since_last_repayment',     # recency of repayment activity (capped at 365)
]

# Minimum real DB samples before switching away from synthetic CSV fallback.
# 100 ensures the model is trained on meaningful diversity before going live.
REAL_DATA_THRESHOLD = 100

# Re-train the default-risk model after every N new fully-repaid loan outcomes.
# Lower = more frequent retraining; higher = less compute but slower learning.
RETRAIN_EVERY_N = 10


def _ensure_model_dir():
    """Ensure model directory exists before writing .pkl files."""
    os.makedirs(MODEL_DIR, exist_ok=True)


def _synthetic_data_path(filename: str) -> str:
    """Return the absolute path to a file inside the synthetic_data/ directory."""
    return os.path.join(settings.BASE_DIR, 'synthetic_data', filename)


def _load_csv_rows(filename: str) -> List[Dict]:
    """Load all rows from a synthetic CSV file as a list of dicts.
    Returns empty list if the file does not exist (safe fallback).
    The utf-8-sig encoding strips the BOM character from Excel-exported CSVs.
    """
    path = _synthetic_data_path(filename)
    if not os.path.exists(path):
        return []

    with open(path, newline='', encoding='utf-8-sig') as handle:
        return list(csv.DictReader(handle))


def _parse_date(value) -> Optional[datetime]:
    """Robustly parse a date/datetime from various string formats.
    Tries multiple common formats before falling back to fromisoformat().
    Returns None if parsing fails so callers can handle missing dates gracefully.
    """
    if not value:
        return None
    if isinstance(value, datetime):
        return value
    text = str(value).strip()
    for formatter in ('%Y-%m-%d', '%Y-%m-%d %H:%M:%S', '%Y-%m-%dT%H:%M:%S'):
        try:
            return datetime.strptime(text, formatter)
        except ValueError:
            continue
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        return None


def _safe_int(value, default: int = 0) -> int:
    """Convert any value to int, returning default on None, empty string, or parse error."""
    try:
        if value in (None, ''):
            return default
        return int(float(value))
    except (TypeError, ValueError):
        return default


def _safe_float(value, default: float = 0.0) -> float:
    """Convert any value to float, returning default on None, empty string, or parse error."""
    try:
        if value in (None, ''):
            return default
        return float(value)
    except (TypeError, ValueError):
        return default


def _select_latest_snapshot_before(snapshot_rows: List[Dict], member_id: str, cutoff: Optional[datetime]) -> Optional[Dict]:
    """Find the most recent credit-score snapshot row for a member before a cutoff date.
    
    Used when joining synthetic loan-risk rows with credit-score rows to build training
    examples: we want the score that was current at the time the loan was made, not
    the member's current score (which would be data leakage).
    
    Returns the latest qualifying row dict, or None if no match found.
    """
    candidates = []
    for row in snapshot_rows:
        if str(row.get('member_id')) != str(member_id):
            continue
        row_date = _parse_date(row.get('calculated_date'))
        # Only include snapshots that predate the loan prediction date
        if cutoff is not None and row_date is not None and row_date > cutoff:
            continue
        candidates.append((row_date or datetime.min, row))
    if not candidates:
        return None
    candidates.sort(key=lambda item: item[0])
    return candidates[-1][1]  # Return the most recent qualifying snapshot


def _bucket_delay_days(delay_days: float) -> str:
    if delay_days <= 0:
        return 'on_time'
    if delay_days <= 7:
        return 'short_delay'
    if delay_days <= 30:
        return 'moderate_delay'
    return 'severe_delay'


def _build_delay_reason_entries(feature_values: Dict[str, float], predicted_days: float, importance_pairs: Optional[List[Tuple[str, float]]] = None) -> List[str]:
    reasons = []
    if feature_values.get('member_credit_score', 100) < 60:
        reasons.append('Member credit score is below 60.')
    if feature_values.get('duration_days', 0) > 90:
        reasons.append('Longer repayment duration increases delay exposure.')
    if feature_values.get('loan_amount', 0) > feature_values.get('member_credit_score', 0) * 12:
        reasons.append('Loan amount is high relative to the member score.')
    if feature_values.get('late_penalty_rate', 0) >= 2:
        reasons.append('Late penalty rate indicates the loan has overdue risk pressure.')

    if importance_pairs:
        ranked = [name for name, score in importance_pairs if score > 0][:3]
        if ranked:
            reasons.append(f'Top model drivers: {", ".join(ranked)}.')

    if not reasons:
        reasons.append(f'Predicted delay is low at about {predicted_days:.1f} day(s).')
    return reasons


def prepare_training_data() -> Tuple[np.ndarray, np.ndarray, Dict]:
    """
    Prepare training data from historical credit scores and loan outcomes.
    
    Features: 8-element vector matching DEFAULT_FEATURE_NAMES order.
    Target: binary — 1 if loan defaulted (overdue + unpaid), 0 if repaid successfully.
    
    Data source selection:
      - If real DB snapshots >= REAL_DATA_THRESHOLD: use MemberCreditScore + Loan DB rows.
      - Otherwise: fall back to synthetic CSV files (synthetic_loan_risks.csv + 
        synthetic_credit_scores.csv) so the model is never blank on a fresh deployment.
    
    The cutoff-date join prevents data leakage: we only use credit score snapshots that
    existed BEFORE the loan decision was made (point-in-time correctness).
    
    Returns:
        X: Feature matrix (n_samples, 8)
        y: Target vector (n_samples,) — 1 for default, 0 for success
        metadata: Dict with source, sample counts, and default rate
    """
    
    features_list = []
    targets_list = []
    samples_count = 0
    defaults_count = 0

    # ── Real DB data (preferred once enough labelled outcomes exist) ──────────
    snapshots = MemberCreditScore.objects.select_related('member').order_by('calculated_at')

    if snapshots.count() >= REAL_DATA_THRESHOLD:
        for snapshot in snapshots:
            factors = snapshot.factors_json or {}
            if not factors:
                continue  # Skip incomplete snapshots without factor breakdown

            member = snapshot.member
            # Use the snapshot calculation date as the cutoff to avoid data leakage
            cutoff_date = snapshot.calculated_at.date() if snapshot.calculated_at else datetime.now().date()
            loans = Loan.objects.filter(member=member, status__in=['approved', 'repaid'], approval_date__lte=cutoff_date)

            # A member is considered a default if any loan was overdue and unpaid at cutoff
            is_default = False
            for loan in loans:
                remaining = max(Decimal(str(loan.total_repayable)) - Decimal(str(loan.amount_repaid)), Decimal('0'))
                if loan.due_date and loan.due_date < cutoff_date and remaining > 0:
                    is_default = True
                    break

            # ── Build the 8-feature vector ────────────────────────────────────
            max_borrowable = float(snapshot.max_borrowable or 1)
            latest_loan = loans.order_by('-approval_date').first()
            affordability_ratio = float(latest_loan.amount) / max(max_borrowable, 1.0) if latest_loan else 0.5
            repaid_count = float(Loan.objects.filter(
                member=member, status='repaid', approval_date__lte=cutoff_date
            ).count())
            last_contrib = Contribution.objects.filter(
                member=member, status__in=['completed', 'late'], payment_date__lte=cutoff_date
            ).order_by('-payment_date').first()
            # Days since last contribution captures recency of savings habit
            days_since_last_contribution = min(
                float((cutoff_date - last_contrib.payment_date).days) if last_contrib else 90.0, 365.0
            )
            last_repayment = LoanRepayment.objects.filter(
                loan__member=member, repayment_date__lte=cutoff_date
            ).order_by('-repayment_date').first()
            days_since_last_repayment = min(
                float((cutoff_date - last_repayment.repayment_date).days) if last_repayment else 180.0, 365.0
            )

            feature_vector = [
                _safe_float(factors.get('contribution_history')),
                _safe_float(factors.get('payment_timeliness')),
                _safe_float(factors.get('debt_capacity')),
                _safe_float(factors.get('loan_status')),
                affordability_ratio,
                repaid_count,
                days_since_last_contribution,
                days_since_last_repayment,
            ]

            features_list.append(feature_vector)
            targets_list.append(1 if is_default else 0)
            samples_count += 1
            if is_default:
                defaults_count += 1

        data_source = 'database'

    else:
        # ── Synthetic CSV fallback ────────────────────────────────────────────
        # Used on fresh deployments until real data accumulates.
        # The synthetic files mirror the real feature structure but use approximate
        # values for the three extended features (affordability, recency).
        logger.info(
            "Real DB samples (%d) below threshold (%d). Falling back to synthetic CSV data.",
            snapshots.count(), REAL_DATA_THRESHOLD,
        )
        loan_risk_rows = _load_csv_rows('synthetic_loan_risks.csv')
        credit_score_rows = _load_csv_rows('synthetic_credit_scores.csv')

        for row in loan_risk_rows:
            outcome = row.get('actual_outcome')
            if outcome in (None, ''):
                continue

            prediction_date = _parse_date(row.get('prediction_date'))
            snapshot = _select_latest_snapshot_before(credit_score_rows, row.get('member_id'), prediction_date)
            if not snapshot:
                continue

            feature_vector = [
                _safe_float(snapshot.get('contribution_history_score')),
                _safe_float(snapshot.get('payment_timeliness_score')),
                _safe_float(snapshot.get('debt_capacity_score')),
                _safe_float(snapshot.get('loan_status_score')),
                # Approximations for new features from available CSV columns
                _safe_float(row.get('loan_amount'), 200.0) / max(_safe_float(snapshot.get('score'), 50.0) * 5.0, 1.0),
                _safe_float(row.get('cycle'), 1.0),
                30.0,
                max(0.0, _safe_float(row.get('days_overdue'), 30.0)),
            ]

            features_list.append(feature_vector)
            targets_list.append(1 if str(outcome).strip().lower() in {'1', 'yes', 'true', 'default', 'defaulted'} else 0)
            samples_count += 1
            if targets_list[-1] == 1:
                defaults_count += 1

        data_source = 'synthetic_csv'

    X = np.array(features_list) if features_list else np.array([]).reshape(0, 8)
    y = np.array(targets_list) if targets_list else np.array([])

    metadata = {
        'n_samples': samples_count,
        'n_defaults': defaults_count,
        'n_successes': samples_count - defaults_count,
        'default_rate': defaults_count / samples_count if samples_count > 0 else 0,
        'trained_at': datetime.now().isoformat(),
        'feature_names': DEFAULT_FEATURE_NAMES,
        'source': data_source,
    }

    return X, y, metadata


def train_default_prediction_model() -> Dict:
    """
    Train a Random Forest classifier on historical credit score and loan outcome data.
    Persists the fitted model and its feature scaler to disk as .pkl files.

    Hyperparameter choices:
      n_estimators=200  — enough trees for stable probability estimates without being slow
      class_weight='balanced' — automatically up-weights the minority (default) class;
                                Mukando groups typically have <20% default rate
      max_depth=8       — prevents overfitting on small datasets
      min_samples_leaf=2 — further guards against single-sample leaf nodes
      random_state=42   — reproducible train/test splits and tree randomness

    80/20 split is done by slicing (not shuffle) to preserve temporal ordering,
    so the test set is always more recent than the training set.

    Returns:
        Dict with training metrics: accuracy, precision, recall, f1_score, auc
        or {'status': 'skipped', ...} if fewer than 10 samples exist.
    """

    logger.info("Training default prediction model...")
    _ensure_model_dir()

    X, y, metadata = prepare_training_data()

    if len(X) < 10:
        # Not enough labelled history to produce a reliable model
        logger.warning(f"Insufficient training data: {len(X)} samples. Skipping training.")
        return {'status': 'skipped', 'reason': 'insufficient_data', 'samples': len(X)}

    # ── 80/20 temporal train/test split ──────────────────────────────────────
    split_idx = int(0.8 * len(X))
    X_train, X_test = X[:split_idx], X[split_idx:]
    y_train, y_test = y[:split_idx], y[split_idx:]

    # StandardScaler normalises features to zero mean and unit variance.
    # fit_transform on train only — transform() applied to test prevents data leakage.
    scaler = StandardScaler()
    X_train_scaled = scaler.fit_transform(X_train)
    X_test_scaled = scaler.transform(X_test)

    # ── Random Forest classifier ──────────────────────────────────────────────
    # Non-linear decision boundaries capture complex interactions between credit
    # features (e.g. high debt capacity but poor timeliness = medium risk).
    model = RandomForestClassifier(
        n_estimators=200,
        class_weight='balanced',   # counteract imbalanced labels (few defaults vs many repaid)
        max_depth=8,
        min_samples_leaf=2,
        random_state=42,
        n_jobs=-1,                 # use all CPU cores for faster training
    )
    model.fit(X_train_scaled, y_train)

    # ── Evaluation ────────────────────────────────────────────────────────────
    y_pred = model.predict(X_test_scaled)
    proba_matrix = model.predict_proba(X_test_scaled)
    # predict_proba returns a (n, 2) matrix normally; if only one class is in the
    # test split (small dataset), it returns (n, 1) — guard against that.
    y_pred_proba = proba_matrix[:, 1] if proba_matrix.shape[1] > 1 else np.zeros(len(X_test))

    metrics = {
        'status': 'success',
        'accuracy': float(np.mean(y_pred == y_test)),
        'precision': float(np.sum((y_pred == 1) & (y_test == 1)) / max(np.sum(y_pred == 1), 1)),
        'recall': float(np.sum((y_pred == 1) & (y_test == 1)) / max(np.sum(y_test == 1), 1)),
        'f1_score': float(f1_score(y_test, y_pred, zero_division=0)),
        # AUC requires at least 2 classes in the test set to be meaningful
        'auc': float(roc_auc_score(y_test, y_pred_proba)) if len(np.unique(y_test)) > 1 else 0,
        'train_samples': len(X_train),
        'test_samples': len(X_test),
        'training_data': metadata,
    }

    # ── Persist model payload and scaler ─────────────────────────────────────
    # feature_names is stored alongside the model so predict_default_probability()
    # can return named Gini importances even after re-training changes the order.
    with open(DEFAULT_MODEL_PATH, 'wb') as f:
        pickle.dump({'model': model, 'feature_names': metadata['feature_names']}, f)

    with open(SCALER_PATH, 'wb') as f:
        pickle.dump(scaler, f)

    logger.info(f"Model trained successfully: Accuracy={metrics['accuracy']:.2%}, AUC={metrics['auc']:.2%}")

    return metrics


def predict_default_probability(
    contribution_history: float,
    payment_timeliness: float,
    debt_capacity: float,
    loan_status: float,
    affordability_ratio: float = 0.5,
    repaid_loans_count: float = 1.0,
    days_since_last_contribution: float = 30.0,
    days_since_last_repayment: float = 30.0,
) -> Dict:
    """
    Predict default probability using trained Random Forest model.
    Falls back to rule-based if model unavailable.

    Args:
        contribution_history: 0-100 score
        payment_timeliness: 0-100 score
        debt_capacity: 0-100 score
        loan_status: 0-100 score
        affordability_ratio: loan_amount / max_borrowable (higher = riskier)
        repaid_loans_count: number of previously fully repaid loans
        days_since_last_contribution: days since the member's most recent contribution
        days_since_last_repayment: days since the member's most recent loan repayment

    Returns:
        Dict with:
        - probability: 0-100 predicted default probability
        - confidence_lower: model-derived 25th-percentile estimate
        - confidence_upper: model-derived 75th-percentile estimate
        - method: 'ml_model' or 'rule_based'
        - feature_importances: {feature_name: gini_importance}
    """
    
    # ── Try the trained ML model first ───────────────────────────────────────
    try:
        if not os.path.exists(DEFAULT_MODEL_PATH) or not os.path.exists(SCALER_PATH):
            logger.debug("ML model not available, using rule-based prediction")
            return _predict_default_probability_rule_based(
                contribution_history, payment_timeliness, debt_capacity, loan_status,
                affordability_ratio, repaid_loans_count, days_since_last_contribution, days_since_last_repayment,
            )

        with open(SCALER_PATH, 'rb') as f:
            scaler = pickle.load(f)
        with open(DEFAULT_MODEL_PATH, 'rb') as f:
            payload = pickle.load(f)
        # Support both old (bare model) and new (dict with feature_names) pkl formats
        model = payload['model'] if isinstance(payload, dict) else payload
        feature_names = payload.get('feature_names', DEFAULT_FEATURE_NAMES) if isinstance(payload, dict) else DEFAULT_FEATURE_NAMES

        # ── Build 8-feature inference vector in the same order as training ───
        X = np.array([[
            contribution_history, payment_timeliness, debt_capacity, loan_status,
            affordability_ratio, repaid_loans_count, days_since_last_contribution, days_since_last_repayment,
        ]])
        X_scaled = scaler.transform(X)

        # predict_proba returns [[P(class=0), P(class=1)]] — column 1 is default probability
        default_prob = float(model.predict_proba(X_scaled)[0, 1])
        probability = int(default_prob * 100)

        # ── Tree-level confidence interval ────────────────────────────────────
        # Each tree in the forest votes independently; the inter-quartile range of
        # those votes gives a meaningful uncertainty estimate for the UI to display.
        if hasattr(model, 'estimators_'):
            tree_probs = np.array([t.predict_proba(X_scaled)[0, 1] for t in model.estimators_])
            confidence_lower = int(np.percentile(tree_probs, 25) * 100)
            confidence_upper = int(np.percentile(tree_probs, 75) * 100)
        else:
            # Fallback ±15 when estimators are not accessible
            confidence_lower = max(0, probability - 15)
            confidence_upper = min(100, probability + 15)

        # ── Gini feature importances (from Random Forest) ─────────────────────
        # Returned to the admin UI so the risk officer can see which factor drove
        # the prediction (e.g. "payment_timeliness: 0.42 importance").
        feature_importances: Dict[str, float] = {}
        if hasattr(model, 'feature_importances_'):
            feature_importances = {
                name: round(float(imp), 4)
                for name, imp in zip(feature_names, model.feature_importances_)
            }

        return {
            'probability': probability,
            'confidence_lower': confidence_lower,
            'confidence_upper': confidence_upper,
            'method': 'ml_model',
            'feature_importances': feature_importances,
        }

    except Exception as e:
        # Any model load or inference failure falls back to rule-based silently
        logger.warning(f"ML model prediction failed: {e}. Falling back to rule-based.")
        return _predict_default_probability_rule_based(
            contribution_history, payment_timeliness, debt_capacity, loan_status,
            affordability_ratio, repaid_loans_count, days_since_last_contribution, days_since_last_repayment,
        )


def _predict_default_probability_rule_based(
    contribution_history: float,
    payment_timeliness: float,
    debt_capacity: float,
    loan_status: float,
    affordability_ratio: float = 0.5,
    repaid_loans_count: float = 1.0,
    days_since_last_contribution: float = 30.0,
    days_since_last_repayment: float = 30.0,
) -> Dict:
    """
    Deterministic rule-based fallback used when the trained model is unavailable.

    Base formula mirrors the inverse of the 4-factor credit score weights:
      default_risk = 100 - (
          contribution_history  * 0.40   # largest driver: consistent saving habit
        + payment_timeliness    * 0.30   # second: on-time repayment history
        + debt_capacity         * 0.20   # third: how much headroom the member has
        + loan_status           * 0.10   # fourth: current loan health penalty
      )

    Adjustments for the four extended features add/subtract from the base:
      +10 if affordability_ratio > 1.5  (loan exceeds 150% of max borrowable)
      -5  if repaid_loans_count >= 3    (proven track record of repaying)
      +5  if days_since_last_contribution > 60  (recent savings gap)
      +5  if days_since_last_repayment   > 90   (recent repayment gap)

    Confidence interval is wider (±25) than the ML model's IQR because rule-based
    estimates carry higher inherent uncertainty.
    """
    base_probability = 100 - (
        (contribution_history * 0.4) +
        (payment_timeliness * 0.3) +
        (debt_capacity * 0.2) +
        (loan_status * 0.1)
    )

    # Adjustments from expanded features
    if affordability_ratio > 1.5:
        base_probability += 10.0    # loan is too large relative to borrowing capacity
    if repaid_loans_count >= 3:
        base_probability -= 5.0     # good track record of completing repayments
    if days_since_last_contribution > 60:
        base_probability += 5.0     # savings habit has lapsed recently
    if days_since_last_repayment > 90:
        base_probability += 5.0     # hasn't made a payment in 3 months

    probability = int(max(0, min(100, round(base_probability))))

    return {
        'probability': probability,
        'confidence_lower': max(0, probability - 25),
        'confidence_upper': min(100, probability + 25),
        'method': 'rule_based',
        'feature_importances': {},   # No importances available for rule-based output
    }


def calculate_member_score_trend(member_id: int, lookback_days: int = 30) -> Dict:
    """
    Calculate a member's credit score trend over time by comparing their latest
    snapshot against historical checkpoints 30 and 60 days ago.

    trend_direction thresholds:
      > +2  → 'improving'   (at least 2-point improvement in 30 days)
      < -2  → 'declining'   (at least 2-point drop in 30 days)
      else  → 'stable'

    trend_velocity compares the 30-day change with the expected 30-day contribution
    from the 60-day change. A positive velocity means improvement is accelerating.

    all_scores is capped at the last 12 snapshots so the mobile chart doesn't
    render hundreds of data points.

    Returns:
        Dict with current_score, score_30d_ago, score_60d_ago, trend_30d,
        trend_60d, trend_velocity, trend_direction, all_scores.
    """

    cutoff_30d = datetime.now() - timedelta(days=30)
    cutoff_60d = datetime.now() - timedelta(days=60)

    snapshots = MemberCreditScore.objects.filter(
        member_id=member_id
    ).order_by('calculated_at')

    all_scores = [
        {'date': s.calculated_at.isoformat(), 'score': s.score}
        for s in snapshots
    ]

    current_snapshot = snapshots.last()
    score_30d_ago_snapshot = snapshots.filter(calculated_at__lte=cutoff_30d).last()
    score_60d_ago_snapshot = snapshots.filter(calculated_at__lte=cutoff_60d).last()

    current_score = current_snapshot.score if current_snapshot else None
    score_30d_ago = score_30d_ago_snapshot.score if score_30d_ago_snapshot else None
    score_60d_ago = score_60d_ago_snapshot.score if score_60d_ago_snapshot else None

    trend_30d = (current_score - score_30d_ago) if (current_score and score_30d_ago) else None
    trend_60d = (current_score - score_60d_ago) if (current_score and score_60d_ago) else None

    # Velocity: how is the rate of change itself changing?
    trend_velocity = None
    if trend_30d is not None and trend_60d is not None:
        trend_velocity = trend_30d - (trend_60d / 2)  # Compare 30d trend to avg of 60d

    # Classify direction — ±2 point dead-band avoids noise from small fluctuations
    trend_direction = 'stable'
    if trend_30d is not None:
        if trend_30d > 2:
            trend_direction = 'improving'
        elif trend_30d < -2:
            trend_direction = 'declining'

    return {
        'current_score': current_score,
        'score_30d_ago': score_30d_ago,
        'score_60d_ago': score_60d_ago,
        'trend_30d': trend_30d,
        'trend_60d': trend_60d,
        'trend_velocity': trend_velocity,
        'trend_direction': trend_direction,
        'all_scores': all_scores[-12:],   # Last 12 data points — enough for a readable chart
    }


def prepare_repayment_delay_training_data() -> Tuple[np.ndarray, np.ndarray, Dict]:
    """
    Build supervised training data for repayment delay regression from synthetic CSVs.

    Target (y): actual days overdue from synthetic_loans.csv (0 = paid on time).
    Features (X): 8 loan-level attributes that correlate with payment discipline.

    Feature mapping:
      loan_amount          — larger loans may take longer to repay
      interest_rate        — higher rate increases total burden
      late_penalty_rate    — penalty severity may motivate early repayment (or increase default)
      duration_days        — allowed repayment window
      member_credit_score  — overall creditworthiness snapshot
      total_repayable      — full repayment obligation including interest
      cycle                — which contribution cycle the loan was in
      actually_defaulted   — binary flag from synthetic data (1 = confirmed default)

    Returns:
        X: Feature matrix (n_samples, 8)
        y: Days late target vector (n_samples,)  — all values >= 0
        metadata: Dict with n_samples, n_delayed, avg_delay_days, feature_names, source
    """

    loan_rows = _load_csv_rows('synthetic_loans.csv')
    if not loan_rows:
        return np.array([]).reshape(0, 8), np.array([]), {'n_samples': 0, 'source': 'empty'}

    features_list: List[List[float]] = []
    targets_list: List[float] = []
    defaults_count = 0

    for row in loan_rows:
        features = [
            _safe_float(row.get('loan_amount')),
            _safe_float(row.get('interest_rate')),
            _safe_float(row.get('late_penalty_rate')),
            _safe_float(row.get('duration_days')),
            _safe_float(row.get('member_credit_score')),
            _safe_float(row.get('total_repayable')),
            _safe_float(row.get('cycle')),
            _safe_float(row.get('actually_defaulted')),
        ]
        # max(0) ensures no negative delay values in the training set
        delay_days = max(0.0, _safe_float(row.get('days_overdue')))
        features_list.append(features)
        targets_list.append(delay_days)
        if delay_days > 0:
            defaults_count += 1

    X = np.array(features_list, dtype=float)
    y = np.array(targets_list, dtype=float)
    metadata = {
        'n_samples': len(features_list),
        'n_delayed': defaults_count,
        'n_on_time': len(features_list) - defaults_count,
        'avg_delay_days': float(np.mean(y)) if len(y) else 0.0,
        'feature_names': [
            'loan_amount',
            'interest_rate',
            'late_penalty_rate',
            'duration_days',
            'member_credit_score',
            'total_repayable',
            'cycle',
            'actually_defaulted',
        ],
        'source': 'synthetic_csv',
        'trained_at': datetime.now().isoformat(),
    }
    return X, y, metadata


def train_repayment_delay_model() -> Dict:
    """
    Train a Random Forest regressor that predicts how many days late a loan repayment
    will be based on loan characteristics and the member's credit score.

    Uses the same 80/20 temporal split strategy as the default-risk classifier.
    Evaluation metrics: MAE, RMSE, R² — appropriate for regression tasks.
    The r2_score is only computed when the test set has more than one distinct value
    to avoid a ZeroDivisionError from sklearn.
    """

    _ensure_model_dir()
    X, y, metadata = prepare_repayment_delay_training_data()
    if len(X) < 10:
        return {'status': 'skipped', 'reason': 'insufficient_data', 'samples': len(X)}

    split_idx = max(1, int(0.8 * len(X)))
    X_train, X_test = X[:split_idx], X[split_idx:]
    y_train, y_test = y[:split_idx], y[split_idx:]
    if len(X_test) == 0:
        X_train, X_test, y_train, y_test = X[:-1], X[-1:], y[:-1], y[-1:]

    scaler = StandardScaler()
    X_train_scaled = scaler.fit_transform(X_train)
    X_test_scaled = scaler.transform(X_test)

    model = RandomForestRegressor(n_estimators=200, random_state=42, min_samples_leaf=2)
    model.fit(X_train_scaled, y_train)
    y_pred = model.predict(X_test_scaled)

    metrics = {
        'status': 'success',
        'mae': float(mean_absolute_error(y_test, y_pred)) if len(y_test) else 0.0,
        'rmse': float(np.sqrt(mean_squared_error(y_test, y_pred))) if len(y_test) else 0.0,
        'r2': float(r2_score(y_test, y_pred)) if len(np.unique(y_test)) > 1 and len(y_test) else 0.0,
        'train_samples': int(len(X_train)),
        'test_samples': int(len(X_test)),
        'training_data': metadata,
    }

    with open(DELAY_MODEL_PATH, 'wb') as handle:
        pickle.dump({'model': model, 'feature_names': metadata['feature_names']}, handle)
    with open(DELAY_SCALER_PATH, 'wb') as handle:
        pickle.dump(scaler, handle)

    return metrics


def predict_repayment_delay(
    loan_amount: float,
    duration_days: float,
    member_credit_score: float,
    interest_rate: float,
    late_penalty_rate: float,
    total_repayable: Optional[float] = None,
    cycle: float = 1.0,
    actually_defaulted: float = 0.0,
) -> Dict:
    """
    Predict expected repayment delay in days for a loan.

    Tries the trained Random Forest regressor first.
    Falls back to a deterministic heuristic if the model file is missing:
      delay ≈ (100 - credit_score) × 0.35            — poor score = more delay
             + max(0, duration_days - 60) × 0.18     — longer loans drift later
             + max(0, loan_amount/200 - 1) × 3       — over-leverage premium
             + 5 days if actually_defaulted flag set

    delay_category is a bucket label: 'on_time', 'slight', 'moderate', 'severe'.
    Confidence intervals use tree-level IQR for the ML path, ±5 for heuristic.
    """

    feature_values = {
        'loan_amount': _safe_float(loan_amount),
        'interest_rate': _safe_float(interest_rate),
        'late_penalty_rate': _safe_float(late_penalty_rate),
        'duration_days': _safe_float(duration_days),
        'member_credit_score': _safe_float(member_credit_score),
        'total_repayable': _safe_float(total_repayable or 0.0),
        'cycle': _safe_float(cycle),
        'actually_defaulted': _safe_float(actually_defaulted),
    }
    X = np.array([[feature_values[key] for key in [
        'loan_amount', 'interest_rate', 'late_penalty_rate', 'duration_days',
        'member_credit_score', 'total_repayable', 'cycle', 'actually_defaulted'
    ]]], dtype=float)

    if not os.path.exists(DELAY_MODEL_PATH) or not os.path.exists(DELAY_SCALER_PATH):
        predicted_delay = max(
            0.0,
            (100 - feature_values['member_credit_score']) * 0.35
            + max(0.0, feature_values['duration_days'] - 60) * 0.18
            + max(0.0, feature_values['loan_amount'] / 200.0 - 1.0) * 3.0
            + (5.0 if feature_values['actually_defaulted'] > 0 else 0.0)
        )
        importance_pairs = [('member_credit_score', 1.0), ('duration_days', 0.8), ('loan_amount', 0.7)]
        reasons = _build_delay_reason_entries(feature_values, predicted_delay, importance_pairs)
        return {
            'predicted_days_late': round(predicted_delay, 1),
            'delay_category': _bucket_delay_days(predicted_delay),
            'confidence_lower': round(max(0.0, predicted_delay - 5.0), 1),
            'confidence_upper': round(predicted_delay + 5.0, 1),
            'method': 'heuristic',
            'reasons': reasons,
        }

    try:
        with open(DELAY_SCALER_PATH, 'rb') as handle:
            scaler = pickle.load(handle)
        with open(DELAY_MODEL_PATH, 'rb') as handle:
            payload = pickle.load(handle)
        model = payload['model'] if isinstance(payload, dict) else payload

        X_scaled = scaler.transform(X)
        predicted_delay = float(model.predict(X_scaled)[0])
        if hasattr(model, 'estimators_'):
            estimator_predictions = np.array([est.predict(X_scaled)[0] for est in model.estimators_])
            confidence_lower = max(0.0, float(np.percentile(estimator_predictions, 25)))
            confidence_upper = max(0.0, float(np.percentile(estimator_predictions, 75)))
        else:
            confidence_lower = max(0.0, predicted_delay - 5.0)
            confidence_upper = predicted_delay + 5.0

        importance_pairs = []
        if hasattr(model, 'feature_importances_'):
            feature_names = payload.get('feature_names', list(feature_values.keys())) if isinstance(payload, dict) else list(feature_values.keys())
            importance_pairs = sorted(zip(feature_names, model.feature_importances_), key=lambda item: item[1], reverse=True)

        reasons = _build_delay_reason_entries(feature_values, predicted_delay, importance_pairs)
        return {
            'predicted_days_late': round(max(0.0, predicted_delay), 1),
            'delay_category': _bucket_delay_days(predicted_delay),
            'confidence_lower': round(max(0.0, confidence_lower), 1),
            'confidence_upper': round(max(confidence_lower, confidence_upper), 1),
            'method': 'delay_model',
            'reasons': reasons,
        }
    except Exception as exc:
        logger.warning(f'Repayment delay prediction failed: {exc}')
        return predict_repayment_delay(
            loan_amount=loan_amount,
            duration_days=duration_days,
            member_credit_score=member_credit_score,
            interest_rate=interest_rate,
            late_penalty_rate=late_penalty_rate,
            total_repayable=total_repayable,
            cycle=cycle,
            actually_defaulted=actually_defaulted,
        ) if False else {
            'predicted_days_late': 0.0,
            'delay_category': 'on_time',
            'confidence_lower': 0.0,
            'confidence_upper': 3.0,
            'method': 'heuristic',
            'reasons': ['Unable to load the delay model; using conservative fallback.'],
        }


def _weekly_cashflow_series_from_csv() -> List[Dict]:
    """
    Aggregate synthetic contribution and loan data into a time-ordered list of
    weekly cashflow buckets.  Each bucket covers a Monday-anchored week.

    Net cashflow per week = contributions_in + repayments_in - loan_outflows_out
    Cumulative cashflow is a running sum across all weeks (proxy for group fund balance).

    This series is used both as the training dataset for the cashflow forecast model
    and as the recent-history input to the autoregressive forecast loop.
    """
    contributions = _load_csv_rows('synthetic_contributions.csv')
    loans = _load_csv_rows('synthetic_loans.csv')

    weekly_totals: Dict[datetime, Dict[str, float]] = defaultdict(lambda: {'contributions': 0.0, 'repayments': 0.0, 'loan_outflow': 0.0})

    def week_start(value):
        parsed = _parse_date(value)
        if not parsed:
            return None
        start = parsed.date() - timedelta(days=parsed.weekday())
        return datetime.combine(start, datetime.min.time())

    for row in contributions:
        bucket = week_start(row.get('payment_date'))
        if not bucket:
            continue
        weekly_totals[bucket]['contributions'] += _safe_float(row.get('amount'))

    for row in loans:
        approval_bucket = week_start(row.get('approval_date'))
        if approval_bucket:
            weekly_totals[approval_bucket]['loan_outflow'] += _safe_float(row.get('loan_amount'))
        repayment_bucket = week_start(row.get('repaid_date'))
        if repayment_bucket and str(row.get('status')).upper() == 'REPAID':
            weekly_totals[repayment_bucket]['repayments'] += _safe_float(row.get('total_repayable'))

    ordered_weeks = sorted(weekly_totals.items(), key=lambda item: item[0])
    series = []
    cumulative = 0.0
    for idx, (week, totals) in enumerate(ordered_weeks):
        net = totals['contributions'] + totals['repayments'] - totals['loan_outflow']
        cumulative += net
        series.append({
            'week_index': idx,
            'week_start': week,
            'contributions': totals['contributions'],
            'repayments': totals['repayments'],
            'loan_outflow': totals['loan_outflow'],
            'net_cashflow': net,
            'cumulative_cashflow': cumulative,
        })
    return series


def prepare_cashflow_training_data() -> Tuple[np.ndarray, np.ndarray, Dict]:
    """
    Prepare a weekly cashflow dataset for training the forecast regression model.

    Uses a 3-lag sliding window (lag_1, lag_2, lag_3) plus a 3-week rolling mean
    as feature inputs. This is an autoregressive approach: the model learns to
    predict next week's net cashflow from the recent history of cashflow values
    plus the structural weekly metrics (contributions, repayments, outflows).

    Requires at least 6 weekly data points (3 lags + 3 predictions minimum).
    """

    series = _weekly_cashflow_series_from_csv()
    if len(series) < 6:
        return np.array([]).reshape(0, 8), np.array([]), {'n_samples': len(series), 'source': 'insufficient_data'}

    features_list: List[List[float]] = []
    targets_list: List[float] = []

    for idx in range(3, len(series)):
        current = series[idx]
        lag_1 = series[idx - 1]['net_cashflow']
        lag_2 = series[idx - 2]['net_cashflow']
        lag_3 = series[idx - 3]['net_cashflow']
        rolling_mean_3 = (lag_1 + lag_2 + lag_3) / 3.0
        features_list.append([
            current['week_index'],
            current['contributions'],
            current['repayments'],
            current['loan_outflow'],
            lag_1,
            lag_2,
            lag_3,
            rolling_mean_3,
        ])
        targets_list.append(current['net_cashflow'])

    X = np.array(features_list, dtype=float)
    y = np.array(targets_list, dtype=float)
    metadata = {
        'n_samples': len(features_list),
        'feature_names': [
            'week_index', 'contributions', 'repayments', 'loan_outflow',
            'lag_1', 'lag_2', 'lag_3', 'rolling_mean_3',
        ],
        'source': 'synthetic_csv',
        'trained_at': datetime.now().isoformat(),
        'weekly_points': len(series),
    }
    return X, y, metadata


def train_cashflow_forecast_model() -> Dict:
    """
    Train a Linear Regression model that forecasts next week's net cashflow.

    Linear Regression is intentionally chosen here over Random Forest because:
      - Cashflow time series are mostly linear trend + noise for small groups
      - Lower risk of overfitting on limited synthetic data
      - Faster inference during live forecast calls

    Autoregressive forecast at inference time: feed each prediction back as the
    next lag-1 input so the model can project 13 weeks (90 days) ahead.
    """

    _ensure_model_dir()
    X, y, metadata = prepare_cashflow_training_data()
    if len(X) < 5:
        return {'status': 'skipped', 'reason': 'insufficient_data', 'samples': len(X)}

    split_idx = max(1, int(0.8 * len(X)))
    X_train, X_test = X[:split_idx], X[split_idx:]
    y_train, y_test = y[:split_idx], y[split_idx:]
    if len(X_test) == 0:
        X_train, X_test, y_train, y_test = X[:-1], X[-1:], y[:-1], y[-1:]

    scaler = StandardScaler()
    X_train_scaled = scaler.fit_transform(X_train)
    X_test_scaled = scaler.transform(X_test)

    model = LinearRegression()
    model.fit(X_train_scaled, y_train)
    y_pred = model.predict(X_test_scaled)

    metrics = {
        'status': 'success',
        'mae': float(mean_absolute_error(y_test, y_pred)) if len(y_test) else 0.0,
        'rmse': float(np.sqrt(mean_squared_error(y_test, y_pred))) if len(y_test) else 0.0,
        'r2': float(r2_score(y_test, y_pred)) if len(np.unique(y_test)) > 1 and len(y_test) else 0.0,
        'train_samples': int(len(X_train)),
        'test_samples': int(len(X_test)),
        'training_data': metadata,
    }

    with open(CASHFLOW_MODEL_PATH, 'wb') as handle:
        pickle.dump({'model': model, 'feature_names': metadata['feature_names']}, handle)
    with open(CASHFLOW_SCALER_PATH, 'wb') as handle:
        pickle.dump(scaler, handle)

    return metrics


def forecast_cashflow(horizon_days: int = 90) -> Dict:
    """
    Forecast cumulative cashflow for 7, 30, and 90-day horizons.

    Algorithm:
      1. Build the weekly series from synthetic CSVs.
      2. If the trained model exists, run an autoregressive loop for 13 weeks:
         each week's prediction becomes the next iteration's lag-1 input.
      3. If the model is absent, fall back to a simple linear extrapolation
         based on the trend between the last 3 observed weeks.

    Returns scalar forecasts for 7 days (1 week), 30 days (4 weeks),
    and 90 days (13 weeks) plus the full weeklyForecasts list for charting.
    trendDirection is derived from whether the last forecast week is higher or
    lower than the first forecast week.
    """

    series = _weekly_cashflow_series_from_csv()
    if len(series) < 4:
        return {
            'method': 'insufficient_data',
            'currentWeeklyNetCashflow': 0.0,
            'forecast7Days': 0.0,
            'forecast30Days': 0.0,
            'forecast90Days': 0.0,
            'trendDirection': 'stable',
            'weeklyForecasts': [],
        }

    recent = series[-3:]
    recent_net = [item['net_cashflow'] for item in recent]
    recent_contributions = np.mean([item['contributions'] for item in recent])
    recent_repayments = np.mean([item['repayments'] for item in recent])
    recent_outflow = np.mean([item['loan_outflow'] for item in recent])

    if not os.path.exists(CASHFLOW_MODEL_PATH) or not os.path.exists(CASHFLOW_SCALER_PATH):
        trend = recent_net[-1] - recent_net[0]
        weekly_forecasts = []
        running = recent_net[-1]
        for step in range(13):
            running = running + (trend / max(len(recent_net) - 1, 1))
            weekly_forecasts.append(running)
        forecast_7 = weekly_forecasts[0]
        forecast_30 = float(np.sum(weekly_forecasts[:4]))
        forecast_90 = float(np.sum(weekly_forecasts[:13]))
        return {
            'method': 'trend_fallback',
            'currentWeeklyNetCashflow': float(recent_net[-1]),
            'forecast7Days': round(forecast_7, 2),
            'forecast30Days': round(forecast_30, 2),
            'forecast90Days': round(forecast_90, 2),
            'trendDirection': 'improving' if trend > 0 else 'declining' if trend < 0 else 'stable',
            'weeklyForecasts': weekly_forecasts,
        }

    try:
        with open(CASHFLOW_SCALER_PATH, 'rb') as handle:
            scaler = pickle.load(handle)
        with open(CASHFLOW_MODEL_PATH, 'rb') as handle:
            payload = pickle.load(handle)
        model = payload['model'] if isinstance(payload, dict) else payload

        future_weekly_forecasts = []
        lag_1, lag_2, lag_3 = recent_net[-1], recent_net[-2], recent_net[-3]
        next_week_index = series[-1]['week_index'] + 1

        for step in range(13):
            feature_vector = np.array([[next_week_index, recent_contributions, recent_repayments, recent_outflow, lag_1, lag_2, lag_3, (lag_1 + lag_2 + lag_3) / 3.0]], dtype=float)
            scaled_vector = scaler.transform(feature_vector)
            forecast_value = float(model.predict(scaled_vector)[0])
            future_weekly_forecasts.append(round(forecast_value, 2))
            lag_3, lag_2, lag_1 = lag_2, lag_1, forecast_value
            next_week_index += 1

        forecast_7 = future_weekly_forecasts[0]
        forecast_30 = float(np.sum(future_weekly_forecasts[:4]))
        forecast_90 = float(np.sum(future_weekly_forecasts[:13]))
        trend_direction = 'improving' if future_weekly_forecasts[-1] > future_weekly_forecasts[0] else 'declining' if future_weekly_forecasts[-1] < future_weekly_forecasts[0] else 'stable'

        return {
            'method': 'cashflow_model',
            'currentWeeklyNetCashflow': float(recent_net[-1]),
            'forecast7Days': round(forecast_7, 2),
            'forecast30Days': round(forecast_30, 2),
            'forecast90Days': round(forecast_90, 2),
            'trendDirection': trend_direction,
            'weeklyForecasts': future_weekly_forecasts,
        }
    except Exception as exc:
        logger.warning(f'Cashflow forecast failed: {exc}')
        return forecast_cashflow(horizon_days=horizon_days) if False else {
            'method': 'trend_fallback',
            'currentWeeklyNetCashflow': float(recent_net[-1]),
            'forecast7Days': float(recent_net[-1]),
            'forecast30Days': float(sum(recent_net[-3:])),
            'forecast90Days': float(sum(recent_net[-3:])) * 3,
            'trendDirection': 'stable',
            'weeklyForecasts': [float(v) for v in recent_net],
        }


def prepare_member_segmentation_data() -> Tuple[np.ndarray, List[Dict], Dict]:
    """
    Create 9-feature member-level profiles for KMeans clustering segmentation.

    Each member is described by:
      latest_score            — most recent credit score snapshot
      average_score           — mean across all snapshots (stability)
      contribution_completion_rate — % of expected contributions made
      contribution_late_rate  — % of completed contributions that were late
      average_delay           — mean days late among late contributions
      loan_default_rate       — % of loans that resulted in default
      loan_repayment_rate     — % of loans fully repaid
      average_loan_amount     — typical borrowing behaviour
      score_trend             — latest_score minus earliest_score (trajectory)

    Returns:
        X: Feature matrix (n_members, 9)
        member_records: List of dicts for annotating cluster assignments
        metadata: Dict with feature names, n_samples, source
    """

    scores = _load_csv_rows('synthetic_credit_scores.csv')
    contributions = _load_csv_rows('synthetic_contributions.csv')
    loans = _load_csv_rows('synthetic_loans.csv')

    if not scores:
        return np.array([]).reshape(0, 8), [], {'n_samples': 0, 'source': 'empty'}

    member_ids = sorted({str(row.get('member_id')) for row in scores if row.get('member_id')})
    feature_rows: List[List[float]] = []
    member_records: List[Dict] = []

    for member_id in member_ids:
        member_scores = [row for row in scores if str(row.get('member_id')) == member_id]
        member_contribs = [row for row in contributions if str(row.get('member_id')) == member_id]
        member_loans = [row for row in loans if str(row.get('member_id')) == member_id]

        latest_score_row = sorted(member_scores, key=lambda row: _parse_date(row.get('calculated_date')) or datetime.min)[-1]
        score_values = [_safe_float(row.get('score')) for row in member_scores]
        late_days = [_safe_float(row.get('days_late')) for row in member_contribs if _safe_float(row.get('days_late')) > 0]
        completed_contribs = [row for row in member_contribs if str(row.get('status')).upper() in {'COMPLETED', 'LATE'}]
        late_contribs = [row for row in member_contribs if str(row.get('status')).upper() == 'LATE']
        defaulted_loans = [row for row in member_loans if _safe_float(row.get('actually_defaulted')) > 0]
        repaid_loans = [row for row in member_loans if str(row.get('status')).upper() == 'REPAID']
        average_loan_amount = float(np.mean([_safe_float(row.get('loan_amount')) for row in member_loans])) if member_loans else 0.0
        average_credit_score = float(np.mean(score_values)) if score_values else 0.0
        score_trend = score_values[-1] - score_values[0] if len(score_values) > 1 else 0.0
        contribution_completion_rate = (len(completed_contribs) / len(member_contribs) * 100.0) if member_contribs else 0.0
        contribution_late_rate = (len(late_contribs) / len(member_contribs) * 100.0) if member_contribs else 0.0
        loan_default_rate = (len(defaulted_loans) / len(member_loans) * 100.0) if member_loans else 0.0
        loan_repayment_rate = (len(repaid_loans) / len(member_loans) * 100.0) if member_loans else 0.0
        average_delay = float(np.mean(late_days)) if late_days else 0.0

        feature_rows.append([
            _safe_float(latest_score_row.get('score')),
            average_credit_score,
            contribution_completion_rate,
            contribution_late_rate,
            average_delay,
            loan_default_rate,
            loan_repayment_rate,
            average_loan_amount,
            score_trend,
        ])
        member_records.append({
            'memberId': member_id,
            'memberName': f'Synthetic Member {member_id}',
            'latestScore': _safe_float(latest_score_row.get('score')),
            'averageScore': average_credit_score,
            'scoreTrend': score_trend,
            'contributionCompletionRate': contribution_completion_rate,
            'contributionLateRate': contribution_late_rate,
            'loanDefaultRate': loan_default_rate,
            'loanRepaymentRate': loan_repayment_rate,
            'averageDelay': average_delay,
            'averageLoanAmount': average_loan_amount,
        })

    X = np.array(feature_rows, dtype=float)
    metadata = {
        'n_samples': len(feature_rows),
        'feature_names': [
            'latest_score', 'average_score', 'contribution_completion_rate', 'contribution_late_rate',
            'average_delay', 'loan_default_rate', 'loan_repayment_rate', 'average_loan_amount', 'score_trend',
        ],
        'source': 'synthetic_csv',
        'trained_at': datetime.now().isoformat(),
    }
    return X, member_records, metadata


def train_member_segmentation_model() -> Dict:
    """
    Train a KMeans clustering model that segments members into 4 behavioural groups.

    Cluster health score is computed from cluster centroids to rank them by
    creditworthiness (so the label 'reliable' consistently maps to the best cluster
    regardless of what KMeans label it gets assigned at training time):

      health_score = latest_score × 0.30
                   + avg_score    × 0.20
                   + completion%  × 0.20
                   - late_rate%   × 0.20
                   - avg_delay    × 0.10
                   - default_rate × 0.20
                   + repayment%   × 0.15
                   + score_trend  × 0.10

    Segment labels (ordered best→worst): 'reliable', 'growing', 'stable', 'watchlist'
    n_clusters = min(4, n_members) so small groups don't crash training.
    """

    _ensure_model_dir()
    X, member_records, metadata = prepare_member_segmentation_data()
    if len(X) < 4:
        return {'status': 'skipped', 'reason': 'insufficient_data', 'samples': len(X)}

    scaler = StandardScaler()
    X_scaled = scaler.fit_transform(X)
    n_clusters = min(4, len(X))
    model = KMeans(n_clusters=n_clusters, random_state=42, n_init=10)
    cluster_ids = model.fit_predict(X_scaled)

    original_centers = scaler.inverse_transform(model.cluster_centers_)
    health_scores = []
    for cluster_index, center in enumerate(original_centers):
        health_score = (
            center[0] * 0.30 +
            center[1] * 0.20 +
            center[2] * 0.20 -
            center[3] * 0.20 -
            center[4] * 0.10 -
            center[5] * 0.20 +
            center[6] * 0.15 +
            center[8] * 0.10
        )
        health_scores.append((cluster_index, health_score))

    ranked_clusters = [cluster for cluster, _ in sorted(health_scores, key=lambda item: item[1], reverse=True)]
    label_templates = ['reliable', 'growing', 'stable', 'watchlist']
    cluster_label_map = {}
    for index, cluster_id in enumerate(ranked_clusters):
        cluster_label_map[int(cluster_id)] = label_templates[min(index, len(label_templates) - 1)]

    assignments = []
    for record, cluster_id in zip(member_records, cluster_ids):
        label = cluster_label_map.get(int(cluster_id), 'stable')
        if label == 'reliable':
            reason = 'Strong score and repayment behavior.'
        elif label == 'growing':
            reason = 'Positive score trend with healthy contribution activity.'
        elif label == 'watchlist':
            reason = 'Contribution or repayment patterns need closer monitoring.'
        else:
            reason = 'Balanced profile with moderate activity.'
        assignments.append({
            **record,
            'clusterId': int(cluster_id),
            'segment': label,
            'reason': reason,
        })

    segment_counts = defaultdict(int)
    for assignment in assignments:
        segment_counts[assignment['segment']] += 1

    with open(SEGMENTATION_MODEL_PATH, 'wb') as handle:
        pickle.dump({'model': model, 'scaler': scaler, 'cluster_label_map': cluster_label_map, 'feature_names': metadata['feature_names']}, handle)
    with open(SEGMENTATION_SCALER_PATH, 'wb') as handle:
        pickle.dump(scaler, handle)

    return {
        'status': 'success',
        'n_clusters': n_clusters,
        'segment_counts': dict(segment_counts),
        'samples': len(assignments),
        'training_data': metadata,
    }


def segment_members() -> Dict:
    """
    Return member segmentation assignments using the stored KMeans model.

    Falls back to an empty result (rather than crashing) if:
      - Fewer than 4 member profiles are available
      - The model .pkl file doesn't exist yet (model not trained)
      - Any exception occurs during unpickling or prediction

    This function is called from admin analytics views and must never raise.
    """

    X, member_records, metadata = prepare_member_segmentation_data()
    if len(X) < 4 or not os.path.exists(SEGMENTATION_MODEL_PATH):
        return {
            'method': 'fallback',
            'segmentCounts': {},
            'members': [],
            'trainingData': metadata,
        }

    try:
        with open(SEGMENTATION_MODEL_PATH, 'rb') as handle:
            payload = pickle.load(handle)

        model = payload['model']
        scaler = payload.get('scaler')
        cluster_label_map = payload.get('cluster_label_map', {})
        X_scaled = scaler.transform(X) if scaler else X
        cluster_ids = model.predict(X_scaled)
    except Exception as exc:
        logger.warning(f'Member segmentation failed: {exc}')
        return {
            'method': 'fallback',
            'segmentCounts': {},
            'members': [],
            'trainingData': metadata,
        }

    members = []
    segment_counts = defaultdict(int)
    for record, cluster_id in zip(member_records, cluster_ids):
        segment = cluster_label_map.get(int(cluster_id), 'stable')
        segment_counts[segment] += 1
        members.append({
            **record,
            'clusterId': int(cluster_id),
            'segment': segment,
        })

    return {
        'method': 'cluster_model',
        'segmentCounts': dict(segment_counts),
        'members': members,
        'trainingData': metadata,
    }


def segment_member_profiles(member_profiles: List[Dict]) -> Dict:
    """
    Assign cluster-based segments to arbitrary member profile dicts.

    Unlike segment_members() (which re-reads CSV data), this function accepts
    caller-supplied profile dicts. This allows views.py to pass real-time
    DB-sourced member data for live segmentation without touching the CSV files.

    The pick() helper tries multiple key aliases (snake_case and camelCase) so
    the same function can process both CSV-sourced dicts and DB-serialized dicts.

    Falls back to {'method': 'fallback', ...} on any error — never raises.
    """

    if not member_profiles or not os.path.exists(SEGMENTATION_MODEL_PATH):
        return {
            'method': 'fallback',
            'segmentCounts': {},
            'members': [],
        }

    try:
        with open(SEGMENTATION_MODEL_PATH, 'rb') as handle:
            payload = pickle.load(handle)

        model = payload['model']
        scaler = payload.get('scaler')
        cluster_label_map = payload.get('cluster_label_map', {})
        feature_names = payload.get('feature_names', [
            'latest_score', 'average_score', 'contribution_completion_rate', 'contribution_late_rate',
            'average_delay', 'loan_default_rate', 'loan_repayment_rate', 'average_loan_amount', 'score_trend',
        ])
    except Exception as exc:
        logger.warning(f'Member segmentation model load failed: {exc}')
        return {
            'method': 'fallback',
            'segmentCounts': {},
            'members': [],
        }

    def pick(profile: Dict, *names, default=None):
        for name in names:
            if profile.get(name) not in (None, ''):
                return profile.get(name)
        return default

    X = []
    for profile in member_profiles:
        X.append([
            _safe_float(pick(profile, 'latest_score', 'latestScore')),
            _safe_float(pick(profile, 'average_score', 'averageScore')),
            _safe_float(pick(profile, 'contribution_completion_rate', 'contributionCompletionRate')),
            _safe_float(pick(profile, 'contribution_late_rate', 'contributionLateRate')),
            _safe_float(pick(profile, 'average_delay', 'averageDelay')),
            _safe_float(pick(profile, 'loan_default_rate', 'loanDefaultRate')),
            _safe_float(pick(profile, 'loan_repayment_rate', 'loanRepaymentRate')),
            _safe_float(pick(profile, 'average_loan_amount', 'averageLoanAmount')),
            _safe_float(pick(profile, 'score_trend', 'scoreTrend')),
        ])

    X = np.array(X, dtype=float)
    X_scaled = scaler.transform(X) if scaler else X
    cluster_ids = model.predict(X_scaled)

    members = []
    segment_counts = defaultdict(int)
    for profile, cluster_id in zip(member_profiles, cluster_ids):
        segment = cluster_label_map.get(int(cluster_id), 'stable')
        segment_counts[segment] += 1
        if segment == 'reliable':
            reason = 'Strong score and repayment behavior.'
        elif segment == 'growing':
            reason = 'Positive trend with healthy contribution activity.'
        elif segment == 'watchlist':
            reason = 'Late contributions or defaults need monitoring.'
        else:
            reason = 'Balanced profile with moderate risk.'
        members.append({
            'memberId': pick(profile, 'memberId', 'member_id'),
            'memberName': pick(profile, 'memberName', 'member_name', default='Unknown Member'),
            'latestScore': _safe_float(pick(profile, 'latest_score', 'latestScore')),
            'averageScore': _safe_float(pick(profile, 'average_score', 'averageScore')),
            'scoreTrend': _safe_float(pick(profile, 'score_trend', 'scoreTrend')),
            'contributionCompletionRate': _safe_float(pick(profile, 'contribution_completion_rate', 'contributionCompletionRate')),
            'contributionLateRate': _safe_float(pick(profile, 'contribution_late_rate', 'contributionLateRate')),
            'loanDefaultRate': _safe_float(pick(profile, 'loan_default_rate', 'loanDefaultRate')),
            'loanRepaymentRate': _safe_float(pick(profile, 'loan_repayment_rate', 'loanRepaymentRate')),
            'averageDelay': _safe_float(pick(profile, 'average_delay', 'averageDelay')),
            'averageLoanAmount': _safe_float(pick(profile, 'average_loan_amount', 'averageLoanAmount')),
            'clusterId': int(cluster_id),
            'segment': segment,
            'reason': reason,
        })

    return {
        'method': 'cluster_model',
        'featureNames': feature_names,
        'segmentCounts': dict(segment_counts),
        'members': members,
    }


def maybe_schedule_retrain() -> bool:
    """
    Check whether enough new labelled outcomes have accumulated since the last
    training run. If RETRAIN_EVERY_N or more newly-repaid loans exist beyond
    the last retrain checkpoint, retrain the default prediction model inline.

    Returns True when a retrain was triggered and succeeded.
    Never raises — failures are logged and silently ignored so they never
    affect normal request processing.
    """
    try:
        current_count = Loan.objects.filter(status='repaid').count()
        last_count = 0
        if os.path.exists(RETRAIN_SENTINEL_PATH):
            try:
                with open(RETRAIN_SENTINEL_PATH, 'r') as fh:
                    last_count = int(fh.read().strip())
            except (ValueError, IOError):
                last_count = 0

        if current_count - last_count < RETRAIN_EVERY_N:
            return False

        metrics = train_default_prediction_model()
        if metrics.get('status') == 'success':
            with open(RETRAIN_SENTINEL_PATH, 'w') as fh:
                fh.write(str(current_count))
            logger.info(
                'Auto-retrain triggered at %d repaid loans. AUC=%.3f, F1=%.3f',
                current_count, metrics.get('auc', 0.0), metrics.get('f1_score', 0.0),
            )
            return True
        return False
    except Exception as exc:
        logger.warning('Auto-retrain check failed: %s', exc)
        return False


def train_all_ml_models() -> Dict:
    """
    Train all four ML pipeline models in sequence.
    Called from the management command `python manage.py train_ml_models`
    and from admin UI actions.

    Returns a dict keyed by model name containing each model's training metrics.
    Models that lack sufficient data return {'status': 'skipped', ...}.
    """

    return {
        'default_risk': train_default_prediction_model(),
        'repayment_delay': train_repayment_delay_model(),
        'cashflow_forecast': train_cashflow_forecast_model(),
        'member_segmentation': train_member_segmentation_model(),
    }
