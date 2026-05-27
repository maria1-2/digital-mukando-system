"""
Django management command to train all ML feature models from synthetic CSV data.
Usage: python manage.py train_ml_models
"""

from django.core.management.base import BaseCommand
from mukando_app.ml_models import train_all_ml_models


class Command(BaseCommand):
    help = 'Train repayment delay, cashflow forecasting, member segmentation, and default risk models'

    def handle(self, *args, **options):
        self.stdout.write(self.style.SUCCESS('Starting full ML feature training...'))

        try:
            results = train_all_ml_models()

            self.stdout.write(self.style.SUCCESS('\n✓ Full ML training completed successfully!\n'))

            default_metrics = results.get('default_risk', {})
            if default_metrics.get('status') == 'success':
                self.stdout.write('Default risk model:')
                self.stdout.write(f"  Accuracy:  {default_metrics['accuracy']:.2%}")
                self.stdout.write(f"  Precision: {default_metrics['precision']:.2%}")
                self.stdout.write(f"  Recall:    {default_metrics['recall']:.2%}")
                self.stdout.write(f"  F1 Score:  {default_metrics['f1_score']:.2%}")
                self.stdout.write(f"  AUC:       {default_metrics['auc']:.2%}")

            delay_metrics = results.get('repayment_delay', {})
            if delay_metrics.get('status') == 'success':
                self.stdout.write('\nRepayment delay model:')
                self.stdout.write(f"  MAE:   {delay_metrics['mae']:.2f} days")
                self.stdout.write(f"  RMSE:  {delay_metrics['rmse']:.2f} days")
                self.stdout.write(f"  R^2:   {delay_metrics['r2']:.2f}")

            cashflow_metrics = results.get('cashflow_forecast', {})
            if cashflow_metrics.get('status') == 'success':
                self.stdout.write('\nCashflow forecast model:')
                self.stdout.write(f"  MAE:   {cashflow_metrics['mae']:.2f}")
                self.stdout.write(f"  RMSE:  {cashflow_metrics['rmse']:.2f}")
                self.stdout.write(f"  R^2:   {cashflow_metrics['r2']:.2f}")

            segmentation_metrics = results.get('member_segmentation', {})
            if segmentation_metrics.get('status') == 'success':
                self.stdout.write('\nMember segmentation:')
                self.stdout.write(f"  Clusters: {segmentation_metrics['n_clusters']}")
                self.stdout.write(f"  Samples:  {segmentation_metrics['samples']}")
                self.stdout.write(f"  Counts:   {segmentation_metrics['segment_counts']}")

            self.stdout.write(self.style.SUCCESS('\nModel files saved under backend/ml_models/'))

        except Exception as exc:
            self.stdout.write(self.style.ERROR(f'\n✗ Error during full ML training: {exc}'))
            raise
