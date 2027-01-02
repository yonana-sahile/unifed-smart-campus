import re
from django.db import migrations, models


DEFAULT_DEPARTMENTS = [
    ("GENERAL", "General", "", True),
    ("SHARED", "Shared University Stores", "", True),
    ("PHYSICS", "Physics", "Natural Sciences", False),
    ("BIOLOGY", "Biology", "Natural Sciences", False),
    ("CHEMISTRY", "Chemistry", "Natural Sciences", False),
    ("ENGINEERING", "Engineering", "", False),
    ("ICT", "ICT", "", False),
    ("CLINIC", "Clinic", "", False),
]

DEFAULT_CATEGORIES = {
    "ICT_ELECTRONICS": ("ICT & Electronics", False, True),
    "LAB_APPARATUS": ("Laboratory Apparatus", False, True),
    "CHEMICALS_REAGENTS": ("Chemicals & Reagents", True, False),
    "OFFICE_STATIONERY": ("Office Stationery", False, False),
    "ENGINEERING_TOOLS": ("Engineering Tools", False, True),
    "FURNITURE": ("Furniture", False, True),
    "DORMITORY_SUPPLIES": ("Dormitory & Facilities Supplies", False, False),
    "CLINICAL_MEDICAL": ("Clinical & Medical Supplies", True, False),
    "OTHER": ("Other", False, False),
}


def code_for(label):
    code = re.sub(r"[^A-Z0-9]+", "_", label.strip().upper()).strip("_")
    return (code or "DEPARTMENT")[:50]


def seed_registry(apps, schema_editor):
    Department = apps.get_model("App", "MMSDepartment")
    Category = apps.get_model("App", "MMSItemCategory")
    User = apps.get_model("App", "User")
    Inventory = apps.get_model("App", "MaterialInventoryItem")
    Hazard = apps.get_model("App", "HazardousMaterialRecord")

    departments = {name.casefold(): (code, name, parent, shared) for code, name, parent, shared in DEFAULT_DEPARTMENTS}
    for label in User.objects.exclude(department__isnull=True).exclude(department="").values_list("department", flat=True).distinct():
        cleaned = label.strip()
        if cleaned:
            departments.setdefault(cleaned.casefold(), (code_for(cleaned), cleaned, "", False))
    for code, name, parent, shared in departments.values():
        Department.objects.get_or_create(
            code=code,
            defaults={"name": name, "parent": parent, "isShared": shared, "isActive": True},
        )

    inventory_by_id = {str(item.pk): item for item in Inventory.objects.only("id", "department")}
    for record in Hazard.objects.exclude(itemId__isnull=True).exclude(itemId="").iterator():
        item = inventory_by_id.get(str(record.itemId))
        if item is not None and record.department == "GENERAL":
            Hazard.objects.filter(pk=record.pk).update(department=item.department)

    existing_categories = set(Inventory.objects.values_list("category", flat=True))
    for code in sorted(existing_categories | set(DEFAULT_CATEGORIES)):
        if not code:
            continue
        name, chemical_controls, asset_controls = DEFAULT_CATEGORIES.get(
            code,
            (code.replace("_", " ").title(), False, False),
        )
        Category.objects.get_or_create(
            code=code,
            defaults={
                "name": name,
                "isActive": True,
                "requiresChemicalControls": chemical_controls,
                "requiresAssetControls": asset_controls,
            },
        )


class Migration(migrations.Migration):

    dependencies = [
        ("App", "0021_physicalauditsession_warehouse_registry"),
    ]

    operations = [
        migrations.CreateModel(
            name="MMSDepartment",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("code", models.CharField(max_length=50, unique=True)),
                ("name", models.CharField(max_length=150, unique=True)),
                ("parent", models.CharField(blank=True, max_length=150)),
                ("isShared", models.BooleanField(default=False)),
                ("isActive", models.BooleanField(default=True)),
            ],
            options={"ordering": ["name"]},
        ),
        migrations.CreateModel(
            name="MMSItemCategory",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("code", models.CharField(max_length=50, unique=True)),
                ("name", models.CharField(max_length=150, unique=True)),
                ("isActive", models.BooleanField(default=True)),
                ("requiresChemicalControls", models.BooleanField(default=False)),
                ("requiresAssetControls", models.BooleanField(default=False)),
            ],
            options={"ordering": ["name"]},
        ),
        migrations.AddField(
            model_name="materialinventoryitem",
            name="department",
            field=models.CharField(default="GENERAL", max_length=50),
        ),
        migrations.AddField(
            model_name="materialinventoryitem",
            name="serialNumber",
            field=models.CharField(blank=True, max_length=100, null=True),
        ),
        migrations.AddField(
            model_name="materialinventoryitem",
            name="modelNumber",
            field=models.CharField(blank=True, max_length=100, null=True),
        ),
        migrations.AddField(
            model_name="materialinventoryitem",
            name="assetTag",
            field=models.CharField(blank=True, max_length=100, null=True),
        ),
        migrations.AddField(
            model_name="materialinventoryitem",
            name="calibrationDueDate",
            field=models.DateField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="materialinventoryitem",
            name="warrantyExpiry",
            field=models.DateField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="materialinventoryitem",
            name="roomLocation",
            field=models.CharField(blank=True, max_length=255, null=True),
        ),
        migrations.AddField(
            model_name="materialinventoryitem",
            name="expiryDate",
            field=models.DateField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="materialinventoryitem",
            name="msdsUrl",
            field=models.URLField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="materialinventoryitem",
            name="maxStorageQuantity",
            field=models.FloatField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="hazardousmaterialrecord",
            name="department",
            field=models.CharField(default="GENERAL", max_length=50),
        ),
        migrations.RunPython(seed_registry, migrations.RunPython.noop),
    ]
