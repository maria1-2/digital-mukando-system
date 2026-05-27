from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('mukando_app', '0013_passwordresettoken'),
    ]

    operations = [
        migrations.AddField(
            model_name='loanrisksnapshot',
            name='feature_importances_json',
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
