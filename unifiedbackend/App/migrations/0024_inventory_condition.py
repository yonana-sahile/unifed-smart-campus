from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("App", "0023_mms_unit_user_scope"),
    ]

    operations = [
        migrations.AddField(
            model_name="materialinventoryitem",
            name="condition",
            field=models.CharField(blank=True, default="GOOD", max_length=50),
        ),
    ]
