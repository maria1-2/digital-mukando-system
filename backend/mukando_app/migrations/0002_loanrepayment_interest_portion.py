from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('mukando_app', '0001_initial'),
    ]

    operations = [
        migrations.AddField(
            model_name='loanrepayment',
            name='interest_portion',
            field=models.DecimalField(decimal_places=2, default=0, max_digits=10),
        ),
    ]
