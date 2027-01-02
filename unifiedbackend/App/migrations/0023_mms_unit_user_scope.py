from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("App", "0022_mms_department_category_registry"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.AddField(
            model_name="mmsdepartment",
            name="dashboardTitle",
            field=models.CharField(blank=True, max_length=150),
        ),
        migrations.AddField(
            model_name="mmsdepartment",
            name="categories",
            field=models.ManyToManyField(blank=True, related_name="operational_units", to="App.mmsitemcategory"),
        ),
        migrations.AddField(
            model_name="mmsitemcategory",
            name="requiresExpiryTracking",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="mmsitemcategory",
            name="requiresBatchTracking",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="mmsitemcategory",
            name="requiresStorageCondition",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="mmsitemcategory",
            name="requiresSpecification",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="materialinventoryitem",
            name="batchNumber",
            field=models.CharField(blank=True, max_length=100, null=True),
        ),
        migrations.AddField(
            model_name="materialinventoryitem",
            name="storageCondition",
            field=models.CharField(blank=True, max_length=100, null=True),
        ),
        migrations.AddField(
            model_name="materialinventoryitem",
            name="hazardClass",
            field=models.CharField(blank=True, max_length=100, null=True),
        ),
        migrations.AddField(
            model_name="user",
            name="mmsUnit",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="assigned_users",
                to="App.mmsdepartment",
            ),
        ),
        migrations.AddField(
            model_name="user",
            name="mmsAllowedCategories",
            field=models.ManyToManyField(blank=True, related_name="assigned_users", to="App.mmsitemcategory"),
        ),
    ]
