from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


def seed_legacy_warehouses(apps, schema_editor):
    Warehouse = apps.get_model("App", "Warehouse")
    MaterialInventoryItem = apps.get_model("App", "MaterialInventoryItem")
    StockBinCardEntry = apps.get_model("App", "StockBinCardEntry")
    PropertyReturnRecord = apps.get_model("App", "PropertyReturnRecord")
    InterStoreTransferRecord = apps.get_model("App", "InterStoreTransferRecord")

    locations = set()
    for model, field_name in (
        (MaterialInventoryItem, "warehouseLocation"),
        (StockBinCardEntry, "warehouseLocation"),
        (PropertyReturnRecord, "warehouseLocation"),
    ):
        locations.update(
            value for value in model.objects.values_list(field_name, flat=True)
            if value
        )
    for field_name in ("sourceWarehouse", "destinationWarehouse"):
        locations.update(
            value for value in InterStoreTransferRecord.objects.values_list(field_name, flat=True)
            if value
        )

    for index, name in enumerate(sorted(locations), start=1):
        Warehouse.objects.get_or_create(
            name=name,
            defaults={
                "code": f"LEGACY-{index:04d}",
                "campus": "Legacy / unassigned campus",
                "location": "Imported from existing MMS location records",
                "isActive": True,
            },
        )


class Migration(migrations.Migration):

    dependencies = [
        ("App", "0020_materialrequisition_approvedby_and_more"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="PhysicalAuditSession",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("sessionCode", models.CharField(max_length=50, unique=True)),
                ("title", models.CharField(max_length=255)),
                ("status", models.CharField(
                    choices=[("OPEN", "Open"), ("CLOSED", "Closed")],
                    default="OPEN",
                    max_length=10,
                )),
                ("openedAt", models.DateTimeField(auto_now_add=True)),
                ("closedAt", models.DateTimeField(blank=True, null=True)),
                ("closedBy", models.ForeignKey(
                    blank=True,
                    null=True,
                    on_delete=django.db.models.deletion.PROTECT,
                    related_name="mms_audit_sessions_closed",
                    to=settings.AUTH_USER_MODEL,
                )),
                ("openedBy", models.ForeignKey(
                    on_delete=django.db.models.deletion.PROTECT,
                    related_name="mms_audit_sessions_opened",
                    to=settings.AUTH_USER_MODEL,
                )),
            ],
            options={"ordering": ["-openedAt", "-id"]},
        ),
        migrations.CreateModel(
            name="Warehouse",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("code", models.CharField(max_length=50, unique=True)),
                ("name", models.CharField(max_length=255, unique=True)),
                ("campus", models.CharField(max_length=255)),
                ("location", models.CharField(blank=True, max_length=255)),
                ("isActive", models.BooleanField(default=True)),
            ],
        ),
        migrations.RunPython(seed_legacy_warehouses, migrations.RunPython.noop),
        migrations.AddConstraint(
            model_name="physicalauditsession",
            constraint=models.UniqueConstraint(
                condition=models.Q(("status", "OPEN")),
                fields=("status",),
                name="one_open_mms_audit_session",
            ),
        ),
        migrations.AddField(
            model_name="physicalauditentry",
            name="auditSession",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="entries",
                to="App.physicalauditsession",
            ),
        ),
        migrations.AddField(
            model_name="physicalauditentry",
            name="varianceReasonCode",
            field=models.CharField(
                blank=True,
                choices=[
                    ("DAMAGE", "Damage"),
                    ("LOSS", "Loss"),
                    ("RECEIPT_NOT_POSTED", "Receipt not posted"),
                    ("ISSUE_NOT_POSTED", "Issue not posted"),
                    ("TRANSFER_IN_TRANSIT", "Transfer in transit"),
                    ("COUNT_ERROR", "Count error"),
                    ("OTHER", "Other"),
                ],
                max_length=32,
            ),
        ),
    ]
