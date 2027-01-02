from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [('App', '0029_announcement_recipient')]

    operations = [
        migrations.AddField(
            model_name='facility',
            name='floor_number',
            field=models.PositiveSmallIntegerField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name='facility',
            name='apparatus',
            field=models.JSONField(blank=True, default=list),
        ),
    ]
