from rest_framework import permissions
from django.db.models import Q
from .models import MaterialInventoryItem, MMSDepartment, MMSItemCategory


MMS_GLOBAL_ROLES = {'ADMIN', 'MATERIAL_MANAGER', 'AUDITOR'}


def mms_scoped_inventory_queryset(user):
    if not getattr(user, 'mmsUnit_id', None) or user.role in MMS_GLOBAL_ROLES or user.is_superuser:
        return None

    unit = user.mmsUnit
    unit_category_ids = set(unit.categories.values_list('id', flat=True))
    assigned_category_ids = set(user.mmsAllowedCategories.values_list('id', flat=True))
    category_ids = unit_category_ids & assigned_category_ids if assigned_category_ids else unit_category_ids
    if not category_ids:
        return MaterialInventoryItem.objects.none()

    shared_codes = list(MMSDepartment.objects.filter(isActive=True, isShared=True).values_list('code', flat=True))
    return MaterialInventoryItem.objects.filter(
        department__in=[unit.code, *shared_codes],
        category__in=MMSItemCategory.objects.filter(
            id__in=category_ids, isActive=True
        ).values_list('code', flat=True),
    )


def mms_user_can_access_item(user, item, *, allow_shared=True):
    inventory = mms_scoped_inventory_queryset(user)
    if inventory is None:
        return True
    if not inventory.filter(pk=item.pk).exists():
        return False
    if not allow_shared and item.department != user.mmsUnit.code:
        return False
    return True


class IsStudent(permissions.BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role == 'STUDENT'


class IsDeptHead(permissions.BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role == 'DEPARTMENT_HEAD'


class IsDean(permissions.BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role == 'DEAN'


class IsInstructor(permissions.BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role == 'INSTRUCTOR'


class IsAdmin(permissions.BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role == 'ADMIN'


class IsITAdmin(permissions.BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role == 'IT_ADMIN'


class IsAdminOrITAdmin(permissions.BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role in {'ADMIN', 'IT_ADMIN'}


class IsRegistrar(permissions.BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role == 'REGISTRAR'


class IsFinanceOfficer(permissions.BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role == 'FINANCE_OFFICER'


class IsManualPaymentOwnerOrFinanceOfficer(permissions.BasePermission):
    def has_permission(self, request, view):
        return (
            request.user.is_authenticated
            and request.user.role in ('STUDENT', 'FINANCE_OFFICER')
        )

    def has_object_permission(self, request, view, obj):
        return (
            request.user.role == 'FINANCE_OFFICER'
            or (request.user.role == 'STUDENT' and obj.student_id == request.user.id)
        )


class IsAuditor(permissions.BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role == 'AUDITOR'


class IsDormManager(permissions.BasePermission):
    """Only administrative staff may configure dormitory inventory."""

    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role in ('ADMIN', 'REGISTRAR')


class CanManageBooking(permissions.BasePermission):
    """Owner, same-department head, or admin can modify/cancel a booking."""
    message = "You do not have permission to modify this booking."

    def has_object_permission(self, request, view, obj):
        user = request.user
        if not user or not user.is_authenticated:
            return False
        if user.is_superuser or getattr(user, "role", None) in ("ADMIN", "REGISTRAR"):
            return True
        if getattr(user, "role", None) == "DEPARTMENT_HEAD":
            bd = (getattr(obj, "department", "") or "").strip().lower()
            ud = (getattr(user, "department", "") or "").strip().lower()
            if bd and ud and bd == ud:
                return True
        return str(getattr(obj, "requested_by_id", None)) == str(user.id)

class IsMaterialManager(permissions.BasePermission):
    """Allows only Material Managers and Admins to modify MMS data."""

    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role in ('MATERIAL_MANAGER', 'ADMIN')


class MMSRolePermission(permissions.BasePermission):
    """Endpoint-level MMS access matrix; UI visibility is not an authorization boundary."""

    UNIT_ASSIGNED_ROLES = {'STOREKEEPER', 'PROCUREMENT_FINANCE', 'SAFETY_OFFICER'}

    READ_ROLES = {
        'MaterialInventoryItem': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER', 'INSTRUCTOR', 'TEACHER', 'SAFETY_OFFICER'},
        'MaterialRequisition': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER', 'PROCUREMENT_FINANCE', 'SAFETY_OFFICER', 'INSTRUCTOR', 'TEACHER'},
        'FixedAssetItem': {'ADMIN', 'MATERIAL_MANAGER', 'AUDITOR'},
        'GoodsReceivingRecord': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER', 'PROCUREMENT_FINANCE', 'AUDITOR'},
        'UniversityVendor': {'ADMIN', 'MATERIAL_MANAGER', 'PROCUREMENT_FINANCE', 'AUDITOR'},
        'PurchaseOrder': {'ADMIN', 'MATERIAL_MANAGER', 'PROCUREMENT_FINANCE', 'AUDITOR'},
        'AssetDisposalRecord': {'ADMIN', 'MATERIAL_MANAGER', 'AUDITOR'},
        'HazardousMaterialRecord': {'ADMIN', 'MATERIAL_MANAGER', 'SAFETY_OFFICER', 'AUDITOR'},
        'StockBinCardEntry': {
            'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER', 'PROCUREMENT_FINANCE',
            'SAFETY_OFFICER', 'SECURITY_GUARD', 'AUDITOR',
        },
        'DepartmentStoreBudget': {'ADMIN', 'MATERIAL_MANAGER', 'PROCUREMENT_FINANCE', 'AUDITOR'},
        'DonationGrantAsset': {'ADMIN', 'MATERIAL_MANAGER', 'PROCUREMENT_FINANCE', 'AUDITOR'},
        'InterStoreTransferRecord': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER'},
        'PropertyReturnRecord': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER'},
        'Warehouse': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER', 'AUDITOR'},
        'MMSDepartment': {'ADMIN', 'IT_ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER', 'INSTRUCTOR', 'TEACHER', 'SAFETY_OFFICER', 'AUDITOR'},
        'MMSItemCategory': {'ADMIN', 'IT_ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER', 'INSTRUCTOR', 'TEACHER', 'SAFETY_OFFICER', 'AUDITOR'},
        'PhysicalAuditSession': {'ADMIN', 'MATERIAL_MANAGER', 'AUDITOR'},
        'CampusGatePassRecord': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER', 'SECURITY_GUARD', 'AUDITOR'},
        'MaintenanceWorkOrder': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER'},
        'PhysicalAuditEntry': {'ADMIN', 'MATERIAL_MANAGER', 'AUDITOR'},
        'MMSAuditEvent': {'ADMIN', 'MATERIAL_MANAGER', 'AUDITOR'},
    }

    WRITE_ROLES = {
        'MaterialInventoryItem': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER'},
        'MaterialRequisition': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER'},
        'FixedAssetItem': {'ADMIN', 'MATERIAL_MANAGER'},
        'GoodsReceivingRecord': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER'},
        'UniversityVendor': {'ADMIN', 'MATERIAL_MANAGER', 'PROCUREMENT_FINANCE'},
        'PurchaseOrder': {'ADMIN', 'MATERIAL_MANAGER', 'PROCUREMENT_FINANCE'},
        'AssetDisposalRecord': {'ADMIN', 'MATERIAL_MANAGER'},
        'HazardousMaterialRecord': {'ADMIN', 'MATERIAL_MANAGER', 'SAFETY_OFFICER'},
        'StockBinCardEntry': set(),
        'DepartmentStoreBudget': {'ADMIN', 'MATERIAL_MANAGER', 'PROCUREMENT_FINANCE'},
        'DonationGrantAsset': {'ADMIN', 'MATERIAL_MANAGER', 'PROCUREMENT_FINANCE'},
        'InterStoreTransferRecord': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER'},
        'PropertyReturnRecord': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER'},
        'Warehouse': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER'},
        'MMSDepartment': {'ADMIN', 'MATERIAL_MANAGER'},
        'MMSItemCategory': {'ADMIN', 'MATERIAL_MANAGER'},
        'PhysicalAuditSession': {'ADMIN', 'MATERIAL_MANAGER'},
        'CampusGatePassRecord': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER', 'SECURITY_GUARD'},
        'MaintenanceWorkOrder': {'ADMIN', 'MATERIAL_MANAGER', 'STOREKEEPER'},
        'PhysicalAuditEntry': {'ADMIN', 'MATERIAL_MANAGER'},
        'MMSAuditEvent': set(),
    }

    @staticmethod
    def scope_queryset(user, queryset):
        inventory = mms_scoped_inventory_queryset(user)
        if inventory is None:
            return queryset

        model_name = queryset.model.__name__
        unit = user.mmsUnit
        item_ids = inventory.values_list('id', flat=True)
        item_id_strings = inventory.values_list('id', flat=True)
        category_codes = inventory.values_list('category', flat=True)

        if model_name == 'MaterialInventoryItem':
            return queryset.filter(pk__in=item_ids)
        if model_name == 'MaterialRequisition':
            return queryset.filter(
                department__in=[unit.code, unit.name],
                items__itemId__in=item_id_strings,
            ).distinct()
        if model_name == 'GoodsReceivingRecord':
            return queryset.filter(items__itemId__in=item_id_strings).distinct()
        if model_name == 'PurchaseOrder':
            return queryset.filter(department__in=[unit.code, unit.name])
        if model_name == 'DepartmentStoreBudget':
            return queryset.filter(
                Q(departmentId__in=[unit.code, unit.name])
                | Q(departmentName__in=[unit.code, unit.name])
            )
        if model_name == 'DonationGrantAsset':
            return queryset.filter(custodianLab__in=[unit.code, unit.name])
        if model_name == 'InterStoreTransferRecord':
            return queryset.filter(items__itemId__in=item_id_strings).distinct()
        if model_name == 'PropertyReturnRecord':
            return queryset.filter(items__itemId__in=item_id_strings).distinct()
        if model_name == 'HazardousMaterialRecord':
            return queryset.filter(department=unit.code, itemId__in=item_id_strings)
        if model_name == 'StockBinCardEntry':
            return queryset.filter(itemId__in=item_id_strings)
        if model_name == 'PhysicalAuditEntry':
            return queryset.filter(itemId__in=item_id_strings)
        if model_name == 'FixedAssetItem':
            return queryset.filter(
                category__in=category_codes,
                custodianDepartment__in=[unit.code, unit.name],
            )
        if model_name == 'MMSDepartment':
            shared = MMSDepartment.objects.filter(isActive=True, isShared=True)
            return queryset.filter(Q(pk=unit.pk) | Q(pk__in=shared.values_list('pk', flat=True)))
        if model_name == 'MMSItemCategory':
            return queryset.filter(code__in=category_codes, isActive=True)
        return queryset

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated:
            return False
        if user.role == 'AUDITOR':
            model = getattr(getattr(view, 'queryset', None), 'model', None)
            if request.method in permissions.SAFE_METHODS:
                return model is not None and 'AUDITOR' in self.READ_ROLES.get(model.__name__, set())
            return (
                model is not None
                and model.__name__ == 'PhysicalAuditEntry'
                and view.action == 'partial_update'
                and request.method == 'PATCH'
                and 'physicalCount' in request.data
                and set(request.data) <= {'physicalCount', 'discrepancyReason', 'varianceReasonCode'}
            )
        if user.is_superuser or user.role == 'ADMIN':
            return True
        if user.role in self.UNIT_ASSIGNED_ROLES and not getattr(user, 'mmsUnit_id', None):
            return False

        model = getattr(getattr(view, 'queryset', None), 'model', None)
        if model is None:
            return False
        role = user.role
        if request.method in permissions.SAFE_METHODS:
            if role not in self.READ_ROLES.get(model.__name__, set()):
                return False
            if model.__name__ == 'MaterialRequisition' and role in {'INSTRUCTOR', 'TEACHER'}:
                return view.action == 'retrieve' or view.action == 'list'
            return True

        if request.method == 'DELETE':
            return False
        if model.__name__ == 'MaterialRequisition' and view.action == 'create':
            return role in {'INSTRUCTOR', 'TEACHER'} or (
                role in {'STOREKEEPER', 'PROCUREMENT_FINANCE', 'SAFETY_OFFICER'}
                and bool(getattr(user, 'mmsUnit_id', None))
            )
        if model.__name__ == 'CampusGatePassRecord' and role == 'SECURITY_GUARD':
            return view.action == 'partial_update'
        return role in self.WRITE_ROLES.get(model.__name__, set())


class IsIoTManager(permissions.BasePermission):
    """Allows only Admins (and potentially Material Managers) to modify IoT devices."""

    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role in ('ADMIN', 'MATERIAL_MANAGER')


class IsInstructorOrManager(permissions.BasePermission):
    """
    Allows Instructors to create requisitions,
    but only Managers/Admins to update or delete them.
    """

    def has_permission(self, request, view):
        if not request.user.is_authenticated:
            return False

        # Everyone can read (GET)
        if request.method in permissions.SAFE_METHODS:
            return True

        # Instructors can only create (POST)
        if request.method == 'POST' and request.user.role == 'INSTRUCTOR':
            return True

        # Only Managers/Admins can edit or delete
        return request.user.role in ('MATERIAL_MANAGER', 'ADMIN')
