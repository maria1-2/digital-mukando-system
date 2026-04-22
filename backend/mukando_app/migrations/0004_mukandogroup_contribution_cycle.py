from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('mukando_app', '0003_investmentrecord_restructure'),
    ]

    operations = [
        migrations.AddField(
            model_name='mukandogroup',
            name='contribution_cycle',
            field=models.CharField(
                choices=[('weekly', 'Weekly'), ('bi-weekly', 'Bi-Weekly'), ('monthly', 'Monthly')],
                default='monthly',
                max_length=20,
            ),
        ),
    ]
