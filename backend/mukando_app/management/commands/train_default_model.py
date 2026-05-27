"""
Django management command to train the ML default prediction model.
Usage: python manage.py train_default_model
"""

from django.core.management.base import BaseCommand
from mukando_app.ml_models import train_default_prediction_model
import json


class Command(BaseCommand):
    help = 'Train the ML default prediction model using historical credit score data'

    def handle(self, *args, **options):
        self.stdout.write(self.style.SUCCESS('Starting ML model training...'))
        
        try:
            metrics = train_default_prediction_model()
            
            self.stdout.write(self.style.SUCCESS('\n✓ Model training completed successfully!\n'))
            
            if metrics.get('status') == 'success':
                self.stdout.write(f"  Accuracy:  {metrics['accuracy']:.2%}")
                self.stdout.write(f"  Precision: {metrics['precision']:.2%}")
                self.stdout.write(f"  Recall:    {metrics['recall']:.2%}")
                self.stdout.write(f"  F1 Score:  {metrics['f1_score']:.2%}")
                self.stdout.write(f"  AUC:       {metrics['auc']:.2%}")
                self.stdout.write(f"  Train Samples: {metrics['train_samples']}")
                self.stdout.write(f"  Test Samples:  {metrics['test_samples']}")
                
                training_data = metrics.get('training_data', {})
                self.stdout.write(f"\n  Training Data:")
                self.stdout.write(f"    Total Samples: {training_data.get('n_samples', 0)}")
                self.stdout.write(f"    Defaults: {training_data.get('n_defaults', 0)}")
                self.stdout.write(f"    Successes: {training_data.get('n_successes', 0)}")
                self.stdout.write(f"    Default Rate: {training_data.get('default_rate', 0):.2%}")
            
            elif metrics.get('status') == 'skipped':
                self.stdout.write(self.style.WARNING(f"\n⚠ Training skipped: {metrics.get('reason')}"))
                self.stdout.write(f"  Available samples: {metrics.get('samples', 0)}")
                self.stdout.write(f"  Minimum required: 10")
                self.stdout.write("\nThe model will use rule-based predictions until enough data is collected.")
            
            self.stdout.write(self.style.SUCCESS('\nModel location:'))
            self.stdout.write('  backend/ml_models/default_risk_model.pkl')
            self.stdout.write('  backend/ml_models/feature_scaler.pkl')
            
        except Exception as e:
            self.stdout.write(self.style.ERROR(f'\n✗ Error during model training: {str(e)}'))
            raise
