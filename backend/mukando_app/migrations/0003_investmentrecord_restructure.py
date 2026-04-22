from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('mukando_app', '0002_loanrepayment_interest_portion'),
    ]

    operations = [
        migrations.RemoveField(
            model_name='investmentrecord',
            name='budgeted_expenses',
        ),
        migrations.RemoveField(
            model_name='investmentrecord',
            name='budgeted_profit',
        ),
        migrations.RemoveField(
            model_name='investmentrecord',
            name='month',
        ),
        migrations.RemoveField(
            model_name='investmentrecord',
            name='year',
        ),
        migrations.AddField(
            model_name='investmentrecord',
            name='category',
            field=models.CharField(default='General', max_length=100),
        ),
        migrations.AddField(
            model_name='investmentrecord',
            name='completed_date',
            field=models.DateField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name='investmentrecord',
            name='estimated_profit',
            field=models.DecimalField(decimal_places=2, default=0, max_digits=12),
            preserve_default=False,
        ),
        migrations.AddField(
            model_name='investmentrecord',
            name='project_name',
            field=models.CharField(default='Project', max_length=200),
            preserve_default=False,
        ),
        migrations.AddField(
            model_name='investmentrecord',
            name='start_date',
            field=models.DateField(null=True),
        ),
        migrations.AddField(
            model_name='investmentrecord',
            name='status',
            field=models.CharField(choices=[('active', 'Active'), ('complete', 'Complete')], default='active', max_length=15),
        ),
        migrations.AddField(
            model_name='investmentrecord',
            name='target_completion_date',
            field=models.DateField(blank=True, null=True),
        ),
        migrations.AlterField(
            model_name='investmentrecord',
            name='actual_expenses',
            field=models.DecimalField(blank=True, decimal_places=2, max_digits=12, null=True),
        ),
        migrations.AlterField(
            model_name='investmentrecord',
            name='actual_profit',
            field=models.DecimalField(blank=True, decimal_places=2, max_digits=12, null=True),
        ),
        migrations.AddField(
            model_name='investmentrecord',
            name='actual_revenue',
            field=models.DecimalField(blank=True, decimal_places=2, max_digits=12, null=True),
        ),
        migrations.RunSQL(
            sql="UPDATE mukando_app_investmentrecord SET start_date = entered_date WHERE start_date IS NULL;",
            reverse_sql=migrations.RunSQL.noop,
        ),
        migrations.AlterField(
            model_name='investmentrecord',
            name='start_date',
            field=models.DateField(),
        ),
    ]
