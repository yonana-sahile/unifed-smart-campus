from rest_framework import mixins, viewsets, status, permissions
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.exceptions import ValidationError as DRFValidationError
from rest_framework_simplejwt.tokens import RefreshToken
from django.contrib.auth import authenticate
from django.db.models import Avg, Count, Q, F, Sum
from django.forms.models import model_to_dict
from django.core.serializers.json import DjangoJSONEncoder
from django.core.exceptions import PermissionDenied
from django.db import IntegrityError, transaction
from django.db.models.deletion import ProtectedError
from django.utils import timezone
from django.core.mail import send_mail
from django.conf import settings
import math
from .models import *
from .serializers import *
from .permissions import *
import requests
from django.http import FileResponse, HttpResponse, StreamingHttpResponse
from rest_framework.exceptions import NotFound
from .camera_utils import encrypt, decrypt, is_private_ip, camera_get, camera_stream

SNAPSHOT_PATH = "/cgi-bin/snapshot.cgi?channel=1"
CAMERA_ROLES = ("ADMIN", "MATERIAL_MANAGER")


# ---------- QUERY-STRING JWT AUTH (for <img src> MJPEG streams) ----------
from rest_framework.authentication import BaseAuthentication
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.tokens import AccessToken as _AccessToken
from django.contrib.auth import get_user_model as _get_user_model


class QueryStringJWTAuth(BaseAuthentication):
    """
    Accept ``?token=<access_token>`` in the query string.

    Needed because <img src="..."> tags cannot send an Authorization header.
    Only used by the ``video_stream`` action — every other endpoint still
    uses the default JWTAuthentication from settings.
    """

    def authenticate(self, request):
        token = request.query_params.get("token")
        if not token:
            return None  # let the next auth class try (Bearer header path)

        try:
            validated = _AccessToken(token)
            user = _get_user_model().objects.get(id=validated["user_id"])
            return (user, validated)
        except Exception as exc:
            raise AuthenticationFailed(f"Invalid stream token: {exc}")


import json
import random
import secrets
import string
import uuid
from datetime import timedelta


# ---------- AUTH ----------
class AuthViewSet(viewsets.GenericViewSet):
    permission_classes = [permissions.AllowAny]
    serializer_class = UserSerializer

    @action(detail=False, methods=['post'])
    def login(self, request):
        username = request.data.get('username')
        password = request.data.get('password')

        from django.db.models import Q
        from django.contrib.auth import get_user_model
        User = get_user_model()

        user_obj = User.objects.filter(
            Q(username__iexact=username) | Q(email__iexact=username)
        ).first()

        user = None
        if user_obj:
            user = authenticate(username=user_obj.username, password=password)

        if user:
            refresh = RefreshToken.for_user(user)
            return Response({
                'refresh': str(refresh),
                'access': str(refresh.access_token),
                'user': UserSerializer(user).data
            })
        return Response({'error': 'Invalid credentials'}, status=status.HTTP_401_UNAUTHORIZED)

    @action(detail=False, methods=['post'])
    def register(self, request):
        serializer = UserCreateSerializer(data=request.data)
        if serializer.is_valid():
            user = serializer.save()
            refresh = RefreshToken.for_user(user)
            return Response({
                'refresh': str(refresh),
                'access': str(refresh.access_token),
                'user': UserSerializer(user).data
            })
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


# ---------- GENERIC BASE VIEWSET ----------
class BaseViewSet(viewsets.ModelViewSet):
    permission_classes = [permissions.IsAuthenticated]

    def perform_create(self, serializer):
        serializer.save()


class MMSViewSet(BaseViewSet):
    permission_classes = [MMSRolePermission]

    def get_queryset(self):
        queryset = super().get_queryset()
        return MMSRolePermission.scope_queryset(self.request.user, queryset)

    @staticmethod
    def _audit_snapshot(instance):
        return json.loads(json.dumps(model_to_dict(instance), cls=DjangoJSONEncoder))

    def record_mms_event(self, action_name, instance, before=None):
        actor = self.request.user
        MMSAuditEvent.objects.create(
            actor=actor,
            actor_name=actor.get_full_name() or actor.username,
            actor_role=actor.role,
            action=action_name,
            record_type=instance._meta.label,
            record_id=str(instance.pk),
            before=before,
            after=self._audit_snapshot(instance),
        )

    def perform_update(self, serializer):
        if serializer.instance.__class__.__name__ in {
            'GoodsReceivingRecord', 'StockBinCardEntry',
            'InterStoreTransferRecord', 'PropertyReturnRecord',
        }:
            raise PermissionDenied(
                'Posted MMS vouchers are immutable; record a documented correction or reversal.'
            )
        if serializer.instance.__class__.__name__ == 'CampusGatePassRecord' and self.request.user.role == 'SECURITY_GUARD':
            if set(serializer.validated_data) != {'status'}:
                raise DRFValidationError({
                    'detail': 'Security checkout accepts only the status transition to CHECKED_OUT.'
                })
            if serializer.instance.status != 'AUTHORIZED':
                raise DRFValidationError({'status': 'Only an authorized, not-yet-checked-out pass may exit.'})
            if serializer.validated_data['status'] != 'CHECKED_OUT':
                raise DRFValidationError({'status': 'Security may only confirm CHECKED_OUT.'})
            if serializer.instance.validUntil <= timezone.now():
                raise DRFValidationError({'status': 'This gate pass has expired.'})
            before = self._audit_snapshot(serializer.instance)
            instance = serializer.save(
                guardName=self.request.user.get_full_name() or self.request.user.username,
                securityExitTimestamp=timezone.now(),
            )
            self.record_mms_event('GATE_PASS_CHECKED_OUT', instance, before)
            return
        if serializer.instance.__class__.__name__ == 'CampusGatePassRecord':
            raise PermissionDenied('Authorized gate passes are immutable; security checkout is the only permitted update.')
        if (
            serializer.instance.__class__.__name__ == 'MaterialInventoryItem'
            and 'quantityInStock' in serializer.validated_data
        ):
            raise DRFValidationError({
                'quantityInStock': 'Use the audited adjust-stock action to change on-hand quantity.'
            })
        if serializer.instance.__class__.__name__ == 'PhysicalAuditEntry':
            entry = serializer.instance
            before = self._audit_snapshot(entry)
            actor = self.request.user
            if entry.auditSession_id is None:
                raise DRFValidationError({'detail': 'Legacy audit entries are read-only; start a new session snapshot.'})
            if entry.auditSession.status == PhysicalAuditSession.CLOSED:
                raise DRFValidationError({'detail': 'Closed audit sessions and their entries are immutable.'})
            if 'physicalCount' in serializer.validated_data:
                if set(serializer.validated_data) - {'physicalCount', 'discrepancyReason', 'varianceReasonCode'}:
                    raise DRFValidationError({'detail': 'Count updates accept only the physical count and variance explanation.'})
                if actor.role not in {'AUDITOR', 'ADMIN', 'MATERIAL_MANAGER'}:
                    raise PermissionDenied('Only an auditor or independent manager may record a physical count.')
                if entry.isCounted:
                    raise DRFValidationError({'physicalCount': 'Recorded physical counts are immutable; start a new audit cycle to recount.'})
                physical_count = serializer.validated_data['physicalCount']
                if physical_count < 0:
                    raise DRFValidationError({'physicalCount': 'Physical count cannot be negative.'})
                variance = physical_count - entry.systemStock
                reason_code = serializer.validated_data.get('varianceReasonCode', '')
                if variance != 0 and not reason_code:
                    raise DRFValidationError({'varianceReasonCode': 'Select a reason code for every non-zero variance.'})
                serializer.save(
                    physicalCount=physical_count,
                    variance=variance,
                    varianceValueETB=variance * entry.unitCostETB,
                    isCounted=True,
                    countedBy=actor,
                    countedAt=timezone.now(),
                    auditorName=actor.get_full_name() or actor.username,
                    reconciliationStatus='PENDING_REVIEW',
                )
                self.record_mms_event('COUNT_RECORDED', serializer.instance, before)
                return
            if 'reconciliationStatus' in serializer.validated_data:
                if set(serializer.validated_data) - {'reconciliationStatus', 'discrepancyReason'}:
                    raise DRFValidationError({'detail': 'Reconciliation accepts only its status and approval note.'})
                if entry.reconciliationStatus != 'PENDING_REVIEW':
                    raise DRFValidationError({'reconciliationStatus': 'Approved audit entries are immutable.'})
                if actor.role not in {'ADMIN', 'MATERIAL_MANAGER'}:
                    raise PermissionDenied('Only an independent manager may approve audit reconciliation.')
                if not entry.isCounted:
                    raise DRFValidationError({'reconciliationStatus': 'A physical count must be recorded before reconciliation.'})
                if entry.countedBy_id == actor.pk:
                    raise DRFValidationError({'reconciliationStatus': 'The counter cannot approve their own reconciliation.'})
                if serializer.validated_data['reconciliationStatus'] != 'RECONCILED':
                    raise DRFValidationError({'reconciliationStatus': 'Audit entries cannot be reopened or overwritten.'})
                instance = serializer.save()
                self.record_mms_event('RECONCILED', instance, before)
                return
            raise DRFValidationError({'error': 'Audit entries may only record a count or independent reconciliation.'})
        before = self._audit_snapshot(serializer.instance)
        instance = serializer.save()
        self.record_mms_event('UPDATED', instance, before)

    def perform_destroy(self, instance):
        raise PermissionDenied(
            'MMS records are retained for auditability; use a documented cancellation or reversal.'
        )

    def perform_create(self, serializer):
        if serializer.instance is not None:
            raise DRFValidationError({'detail': 'This MMS record cannot be recreated.'})
        model_name = serializer.Meta.model.__name__
        actor_name = self.request.user.get_full_name() or self.request.user.username
        if model_name == 'CampusGatePassRecord':
            if serializer.validated_data.get('status', 'AUTHORIZED') != 'AUTHORIZED':
                raise DRFValidationError({'status': 'A gate pass must be created as AUTHORIZED; security records checkout separately.'})
            if serializer.validated_data.get('validUntil') <= timezone.now():
                raise DRFValidationError({'validUntil': 'A gate pass must have a future expiry time.'})
            instance = serializer.save(authorizedBy=actor_name)
        else:
            instance = serializer.save()
        self.record_mms_event('CREATED', instance)


def _student_course_ids(user):
    sub = Submission.objects.filter(student=user).values_list('course_id', flat=True)
    grd = Grade.objects.filter(student=user).values_list('course_id', flat=True)
    at = ExamAttempt.objects.filter(student=user).values_list('exam__course_id', flat=True)
    return set(list(sub) + list(grd) + list(at))


def _semester_result_state(student, academic_year, semester):
    grades = list(
        Grade.objects.filter(
            student=student,
            course__academic_year=academic_year,
            course__semester=str(semester),
        ).select_related('course__instructor').order_by('course_code')
    )
    if not grades:
        return {
            'complete': False,
            'reason': f'No course registrations were found for semester {semester} of academic year {academic_year}.',
            'grades': grades,
        }

    pending = [
        grade for grade in grades
        if grade.status not in ('SUBMITTED', 'APPROVED')
    ]
    if pending:
        instructors = sorted({
            grade.course.instructor.full_name or grade.course.instructor.username
            for grade in pending
        })
        names = ', '.join(instructors)
        return {
            'complete': False,
            'reason': f'Waiting for finalized results from {names}.',
            'grades': grades,
        }
    return {'complete': True, 'reason': '', 'grades': grades}


def _academic_year_result_state(student, academic_year):
    for semester in (1, 2):
        state = _semester_result_state(student, academic_year, semester)
        if not state['complete']:
            return {
                'complete': False,
                'reason': f'Semester {semester} is not complete: {state["reason"]}',
                'grades': [],
            }
    grades = list(
        Grade.objects.filter(
            student=student,
            course__academic_year=academic_year,
            course__semester__in=('1', '2'),
            status__in=('SUBMITTED', 'APPROVED'),
        ).select_related('course').order_by('course__semester', 'course_code')
    )
    return {'complete': True, 'reason': '', 'grades': grades}


def _active_registrar():
    active_registrars = list(User.objects.filter(
        role='REGISTRAR',
        is_active=True,
        is_active_registrar=True,
    ).order_by('pk'))
    if len(active_registrars) != 1 or not (active_registrars[0].full_name or '').strip():
        return None
    return active_registrars[0]


def _audit_academic_record(request, action, entity_type, entity_id, description):
    AuditLog.objects.create(
        user=request.user,
        user_name=request.user.full_name or request.user.username,
        user_role=request.user.role,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id),
        ip_address=request.META.get('REMOTE_ADDR'),
        description=description,
    )


# ---------- USER ----------
class UserViewSet(BaseViewSet):
    queryset = User.objects.all()
    serializer_class = UserSerializer

    def get_permissions(self):
        if self.action == 'create':
            return [permissions.AllowAny()]
        return super().get_permissions()

    @action(detail=True, methods=['put'], permission_classes=[permissions.IsAuthenticated])
    def update_user(self, request, pk=None):
        target = self.get_object()

        # Only the user themselves, or staff, may edit the record
        if request.user.id != target.id and request.user.role not in (
            "ADMIN", "REGISTRAR", "DEPARTMENT_HEAD", "DEAN",
        ):
            return Response(
                {"error": "You can only edit your own profile."},
                status=status.HTTP_403_FORBIDDEN,
            )

        # Sensitive fields — staff only
        staff_only = {"role", "outstanding_fees", "cgpa", "student_id", "department", "program"}
        for key in staff_only:
            if key in request.data and request.user.role not in ("ADMIN", "REGISTRAR"):
                return Response(
                    {"error": f"Only an admin or registrar can change '{key}'."},
                    status=status.HTTP_403_FORBIDDEN,
                )

        serializer = UserSerializer(target, data=request.data, partial=True)
        if serializer.is_valid():
            serializer.save()
            return Response(serializer.data)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def upload_avatar(self, request, pk=None):
        if request.user.role in ('ADMIN', 'REGISTRAR'):
            user = self.get_object()
        else:
            user = request.user

        image_data = request.data.get('image')
        if not image_data:
            return Response({'error': 'No image provided.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            user.avatar_url = image_data
            user.avatar_updated_at = timezone.now()
            user.save()
            return Response({
                'message': 'Profile photo updated successfully',
                'avatar_url': user.avatar_url,
                'avatar_updated_at': user.avatar_updated_at,
            })
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=False, methods=['post'], permission_classes=[permissions.AllowAny])
    def request_password_reset(self, request):
        email = request.data.get('email', '').strip()

        if not email:
            return Response({"error": "Please provide an email address."}, status=status.HTTP_400_BAD_REQUEST)

        user = User.objects.filter(email__iexact=email).first()
        if not user:
            user = User.objects.filter(student_id__iexact=email).first()

        if not user:
            return Response({"error": "User with this email or Student ID not found."},
                            status=status.HTTP_404_NOT_FOUND)

        PasswordResetOTP.objects.filter(email=user.email).delete()
        otp = str(random.randint(100000, 999999))
        PasswordResetOTP.objects.create(email=user.email, otp_code=otp)

        try:
            send_mail(
                'Unified Smart Campus - Password Reset',
                f'Hello {user.full_name or user.username},\n\nYour password reset code is: {otp}\n\nThis code expires in 10 minutes.',
                settings.EMAIL_HOST_USER,
                [user.email],
                fail_silently=False,
            )
        except Exception as e:
            print(f"Email failed to send: {e}")
            return Response({"error": "Failed to send email. Please contact ICT."},
                            status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        return Response({"message": "OTP sent successfully", "email": user.email})

    @action(detail=False, methods=['post'], permission_classes=[permissions.AllowAny])
    def confirm_password_reset(self, request):
        email = request.data.get('email', '').strip()
        otp = request.data.get('otp', '').strip()
        new_password = request.data.get('new_password')

        if not email or not otp or not new_password:
            return Response({"error": "Missing required fields."}, status=status.HTTP_400_BAD_REQUEST)

        user = User.objects.filter(email__iexact=email).first()
        if not user:
            user = User.objects.filter(student_id__iexact=email).first()

        if not user:
            return Response({"error": "User not found."}, status=status.HTTP_404_NOT_FOUND)

        reset_record = PasswordResetOTP.objects.filter(email=user.email).last()

        if not reset_record:
            return Response({"error": "No OTP requested for this account."}, status=status.HTTP_400_BAD_REQUEST)

        if reset_record.is_expired():
            reset_record.delete()
            return Response({"error": "OTP has expired. Please request a new one."}, status=status.HTTP_400_BAD_REQUEST)

        if reset_record.otp_code != otp:
            return Response({"error": "Invalid OTP code."}, status=status.HTTP_400_BAD_REQUEST)

        user.set_password(new_password)
        user.save()
        reset_record.delete()

        return Response({"message": "Password reset successful."})


# ---------- STAFF REGISTRATION ----------
class StaffRegistrationViewSet(
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    serializer_class = StaffRegistrationSerializer
    permission_classes = [IsAdminOrITAdmin]
    queryset = User.objects.none()
    generated_password = None

    def get_queryset(self):
        return User.objects.filter(role__in=STAFF_REGISTRATION_ROLES).order_by(
            'last_name', 'first_name', 'username',
        )

    @transaction.atomic
    def perform_create(self, serializer):
        staff_user = serializer.save()
        self.generated_password = serializer.generated_password
        AuditLog.objects.create(
            user=self.request.user,
            user_name=self.request.user.full_name or self.request.user.username,
            user_role=self.request.user.role,
            action='CREATE_STAFF_ACCOUNT',
            entity_type='User',
            entity_id=str(staff_user.pk),
            ip_address=self.request.META.get('REMOTE_ADDR'),
            description=(
                f"Created staff account {staff_user.full_name} "
                f"({staff_user.role}) in {staff_user.department}."
            ),
        )

    def create(self, request, *args, **kwargs):
        self.generated_password = None
        response = super().create(request, *args, **kwargs)
        if self.generated_password:
            response.data = {
                **response.data,
                'generated_password': self.generated_password,
            }
        return response

    @action(detail=True, methods=['patch'], url_path='registrar-status')
    @transaction.atomic
    def set_registrar_status(self, request, pk=None):
        staff_user = self.get_object()
        if staff_user.role != 'REGISTRAR':
            return Response(
                {'error': 'Only Registrar accounts can be designated as active Registrar.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        is_active_registrar = request.data.get('is_active_registrar')
        if not isinstance(is_active_registrar, bool):
            return Response(
                {'is_active_registrar': 'A boolean value is required.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        staff_user.is_active_registrar = is_active_registrar
        staff_user.save(update_fields=['is_active_registrar'])
        AuditLog.objects.create(
            user=request.user,
            user_name=request.user.full_name or request.user.username,
            user_role=request.user.role,
            action='SET_ACTIVE_REGISTRAR',
            entity_type='User',
            entity_id=str(staff_user.pk),
            ip_address=request.META.get('REMOTE_ADDR'),
            description=(
                f"Set {staff_user.full_name} active Registrar designation "
                f"to {is_active_registrar}."
            ),
        )
        return Response(self.get_serializer(staff_user).data)


# ---------- COURSE ----------
class CourseViewSet(BaseViewSet):
    serializer_class = CourseSerializer

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return Course.objects.none()
        if user.role == 'INSTRUCTOR':
            return Course.objects.filter(instructor=user)
        if user.role in ('DEPARTMENT_HEAD', 'DEAN'):
            dept = (getattr(user, 'department', None) or '').strip()
            if not dept:
                return Course.objects.none()
            return Course.objects.filter(instructor__department__iexact=dept)

        if user.role == 'STUDENT':
            dept = (getattr(user, 'department', None) or '').strip()
            if dept:
                return Course.objects.filter(department__iexact=dept)
            return Course.objects.all()

        return Course.objects.all()

    def _guard_instructor_change(self, request):
        if 'instructor' not in request.data:
            return None

        if request.user.role not in ('DEPARTMENT_HEAD', 'DEAN', 'REGISTRAR', 'ADMIN'):
            return Response(
                {'error': 'Only a Department Head, Dean, Registrar, or Admin can reassign a course.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        if request.user.role == 'DEPARTMENT_HEAD':
            new_instructor_id = request.data['instructor']
            dept = (getattr(request.user, 'department', None) or '').strip()
            try:
                new_instructor = User.objects.get(pk=new_instructor_id, role='INSTRUCTOR')
            except (User.DoesNotExist, ValueError, TypeError):
                return Response(
                    {'error': 'The specified user is not an instructor.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if (new_instructor.department or '').strip().lower() != dept.lower():
                return Response(
                    {'error': f'You can only assign instructors from your department ({dept}).'},
                    status=status.HTTP_403_FORBIDDEN,
                )

        return None

    def update(self, request, *args, **kwargs):
        denied = self._guard_instructor_change(request)
        if denied:
            return denied
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        denied = self._guard_instructor_change(request)
        if denied:
            return denied
        return super().partial_update(request, *args, **kwargs)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def enroll(self, request, pk=None):
        course = self.get_object()
        student = request.user

        if student.role != 'STUDENT':
            return Response({'error': 'Only students can enroll'}, status=status.HTTP_403_FORBIDDEN)

        if Grade.objects.filter(student=student, course=course).exists():
            return Response({'error': 'You are already enrolled in this course.'}, status=status.HTTP_400_BAD_REQUEST)

        if course.enrolled_students_count >= course.capacity:
            return Response({'error': 'Course is full'}, status=status.HTTP_400_BAD_REQUEST)

        course.enrolled_students_count += 1
        course.save()

        Grade.objects.create(
            student=student,
            student_name=student.full_name,
            course=course,
            course_title=course.course_title,
            course_code=course.course_code,
            credit_hours=course.credit_hours,
            semester=course.semester,
            continuous_assessment_score=0,
            mid_exam_score=0,
            final_exam_score=0,
            total_grade=0,
            status='CALCULATED'
        )

        return Response({'message': 'Enrolled successfully'})


# ---------- COURSE MATERIAL ----------
class CourseScheduleViewSet(BaseViewSet):
    serializer_class = CourseScheduleSerializer

    def get_permissions(self):
        if self.action in ('list', 'retrieve'):
            return [permissions.IsAuthenticated()]
        return [IsDeptHead()]

    def get_queryset(self):
        user = self.request.user
        queryset = CourseSchedule.objects.select_related(
            'course', 'course__instructor',
        )
        if user.role == 'DEPARTMENT_HEAD':
            department = (user.department or '').strip()
            return queryset.filter(course__department__iexact=department) if department else queryset.none()
        if user.role == 'INSTRUCTOR':
            return queryset.filter(course__instructor=user)
        if user.role == 'STUDENT':
            department = (user.department or '').strip()
            return queryset.filter(course__department__iexact=department) if department else queryset
        return queryset.none()


    @staticmethod
    def _audit(request, schedule, action):
        user_name = request.user.full_name or request.user.username
        AuditLog.objects.create(
            user=request.user,
            user_name=user_name,
            user_role=request.user.role,
            action=action,
            entity_type='CourseSchedule',
            entity_id=str(schedule.pk),
            ip_address=request.META.get('REMOTE_ADDR'),
            description=(
                f"{action} schedule for {schedule.course.course_code} in "
                f"{schedule.room} on {schedule.day_of_week} "
                f"{schedule.start_time:%H:%M}-{schedule.end_time:%H:%M}."
            ),
        )

    @staticmethod
    def _validate_no_overlap(course, room, day_of_week, start_time, end_time,
                             academic_year, semester, exclude_id=None):
        conflicts = CourseSchedule.objects.filter(
            academic_year=academic_year,
            semester=semester,
            day_of_week=day_of_week,
            start_time__lt=end_time,
            end_time__gt=start_time,
        ).filter(
            Q(room__iexact=room)
            | Q(course__instructor_id=course.instructor_id)
        )
        if exclude_id is not None:
            conflicts = conflicts.exclude(pk=exclude_id)
        conflict = conflicts.select_related('course').first()
        if conflict:
            raise DRFValidationError({
                'schedule': (
                    f"Time overlaps with {conflict.course.course_code} "
                    f"in {conflict.room} on {conflict.day_of_week}."
                )
            })

    def _validate_department_course(self, course):
        department = (self.request.user.department or '').strip().casefold()
        if not department or (course.department or '').strip().casefold() != department:
            raise DRFValidationError({
                'course': 'You may only schedule courses in your department.'
            })

    @transaction.atomic
    def perform_create(self, serializer):
        values = serializer.validated_data
        self._validate_department_course(values['course'])
        self._validate_no_overlap(
            values['course'], values['room'], values['day_of_week'],
            values['start_time'], values['end_time'],
            values['academic_year'], values['semester'],
        )
        schedule = serializer.save()
        self._audit(self.request, schedule, 'CREATE')

    @transaction.atomic
    def perform_update(self, serializer):
        values = serializer.validated_data
        instance = serializer.instance
        course = values.get('course', instance.course)
        room = values.get('room', instance.room)
        day_of_week = values.get('day_of_week', instance.day_of_week)
        start_time = values.get('start_time', instance.start_time)
        end_time = values.get('end_time', instance.end_time)
        academic_year = values.get('academic_year', instance.academic_year)
        semester = values.get('semester', instance.semester)
        self._validate_department_course(course)
        self._validate_no_overlap(
            course, room, day_of_week, start_time, end_time,
            academic_year, semester, exclude_id=instance.pk,
        )
        schedule = serializer.save()
        self._audit(self.request, schedule, 'UPDATE')

    @transaction.atomic
    def perform_destroy(self, instance):
        self._audit(self.request, instance, 'DELETE')
        instance.delete()


class RegistrarEnrollmentManagementViewSet(viewsets.GenericViewSet):
    serializer_class = GradeSerializer
    permission_classes = [IsRegistrar]
    queryset = Grade.objects.none()

    @staticmethod
    def _student_and_course(request):
        try:
            student_id = int(request.data.get('student_id'))
            course_id = int(request.data.get('course_id'))
        except (TypeError, ValueError):
            raise DRFValidationError({
                'detail': 'Valid student_id and course_id values are required.',
            })

        try:
            student = User.objects.get(pk=student_id, role='STUDENT')
        except User.DoesNotExist:
            raise DRFValidationError({'student_id': 'The specified student was not found.'})
        try:
            course = Course.objects.select_for_update().get(pk=course_id)
        except Course.DoesNotExist:
            raise DRFValidationError({'course_id': 'The specified course was not found.'})
        return student, course

    @staticmethod
    def _notify_participants(request, student, course, action):
        action_label = 'added to' if action == 'ADD' else 'dropped from'
        title_verb = 'added' if action == 'ADD' else 'dropped'
        title = f"Course enrollment {title_verb}: {course.course_code}"
        content = (
            f"{student.full_name} was {action_label} {course.course_code} — "
            f"{course.course_title} by the Registrar."
        )
        recipients = [
            student,
            course.instructor,
            *User.objects.filter(
                role='DEPARTMENT_HEAD',
                department__iexact=course.department,
            ),
        ]
        registrar_name = request.user.full_name or request.user.username
        for recipient in recipients:
            Announcement.objects.create(
                course=course,
                course_title=course.course_title,
                title=title,
                content=content,
                posted_by=registrar_name,
                target_role=recipient.role,
                recipient=recipient,
            )

    @staticmethod
    def _audit(request, student, course, action):
        verb = 'added' if action == 'ADD' else 'dropped'
        direction = 'to' if action == 'ADD' else 'from'
        AuditLog.objects.create(
            user=request.user,
            user_name=request.user.full_name or request.user.username,
            user_role=request.user.role,
            action=f'REGISTRAR_COURSE_{action}',
            entity_type='CourseEnrollment',
            entity_id=f'{student.pk}:{course.pk}',
            ip_address=request.META.get('REMOTE_ADDR'),
            description=(
                f"Registrar {verb} {student.full_name} {direction} "
                f"{course.course_code} — {course.course_title}."
            ),
        )

    @action(detail=False, methods=['post'])
    @transaction.atomic
    def add(self, request):
        student, course = self._student_and_course(request)
        if Grade.objects.filter(student=student, course=course).exists():
            return Response(
                {'error': 'This student is already enrolled in the course.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        enrollment_count = Grade.objects.filter(course=course).count()
        if enrollment_count >= course.capacity:
            return Response({'error': 'Course is full.'}, status=status.HTTP_400_BAD_REQUEST)

        enrollment = Grade.objects.create(
            student=student,
            student_name=student.full_name,
            course=course,
            course_title=course.course_title,
            course_code=course.course_code,
            credit_hours=course.credit_hours,
            semester=course.semester,
        )
        course.enrolled_students_count = Grade.objects.filter(course=course).count()
        course.save(update_fields=['enrolled_students_count'])
        self._notify_participants(request, student, course, 'ADD')
        self._audit(request, student, course, 'ADD')
        return Response(GradeSerializer(enrollment).data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'])
    @transaction.atomic
    def drop(self, request):
        student, course = self._student_and_course(request)
        try:
            enrollment = Grade.objects.select_for_update().get(student=student, course=course)
        except Grade.DoesNotExist:
            return Response(
                {'error': 'This student is not enrolled in the course.'},
                status=status.HTTP_404_NOT_FOUND,
            )
        if enrollment.status in ('SUBMITTED', 'APPROVED'):
            return Response(
                {'error': 'Submitted or approved results cannot be dropped.'},
                status=status.HTTP_409_CONFLICT,
            )

        enrollment.delete()
        course.enrolled_students_count = Grade.objects.filter(course=course).count()
        course.save(update_fields=['enrolled_students_count'])
        self._notify_participants(request, student, course, 'DROP')
        self._audit(request, student, course, 'DROP')
        return Response({'message': 'Student dropped from course.'})


class AcademicAnalyticsViewSet(viewsets.ViewSet):
    PROGRAMS = ('Regular', 'Extension', 'Distance', 'Remedial')

    def get_permissions(self):
        if getattr(self.request.user, 'role', None) == 'DEPARTMENT_HEAD':
            return [IsDeptHead()]
        if getattr(self.request.user, 'role', None) == 'DEAN':
            return [IsDean()]
        return [IsDeptHead()]

    @staticmethod
    def _optional_int(value, field, allowed=None):
        if value in (None, ''):
            return None
        try:
            parsed = int(value)
        except (TypeError, ValueError):
            raise DRFValidationError({field: 'A valid integer is required.'})
        if parsed < 1 or (allowed is not None and parsed not in allowed):
            raise DRFValidationError({field: 'The value is outside the allowed range.'})
        return parsed

    @action(detail=False, methods=['get'])
    def reports(self, request):
        user = request.user
        department = (request.query_params.get('department') or '').strip()
        if user.role == 'DEPARTMENT_HEAD':
            own_department = (user.department or '').strip()
            if not own_department:
                raise DRFValidationError({
                    'department': 'Your account must have a department to view reports.'
                })
            if department and department.casefold() != own_department.casefold():
                raise DRFValidationError({
                    'department': 'Department Heads can only report on their own department.'
                })
            department = own_department

        program = (request.query_params.get('program') or '').strip()
        if program and program not in self.PROGRAMS:
            raise DRFValidationError({
                'program': f"Choose one of: {', '.join(self.PROGRAMS)}."
            })
        academic_year = self._optional_int(
            request.query_params.get('academic_year'),
            'academic_year',
        )
        semester = self._optional_int(
            request.query_params.get('semester'),
            'semester',
            allowed=(1, 2),
        )

        students = User.objects.filter(role='STUDENT')
        courses = Course.objects.all()
        if department:
            students = students.filter(department__iexact=department)
            courses = courses.filter(department__iexact=department)
        if program:
            students = students.filter(program=program)
        if academic_year is not None:
            students = students.filter(academic_year=academic_year)
            courses = courses.filter(academic_year=academic_year)
        if semester is not None:
            students = students.filter(semester=semester)
            courses = courses.filter(semester=str(semester))

        grades = Grade.objects.filter(student__in=students, course__in=courses)
        enrollments_by_program = {
            row['student__program']: row['count']
            for row in grades.values('student__program').annotate(count=Count('id'))
        }
        enrollment_programs = [
            {'program': name, 'count': enrollments_by_program.get(name, 0)}
            for name in self.PROGRAMS
        ]

        finalized_grades = grades.filter(status='APPROVED')
        distribution_counts = {
            row['letter_grade']: row['count']
            for row in finalized_grades.values('letter_grade').annotate(count=Count('id'))
        }
        grade_distribution = [
            {'letter_grade': letter, 'count': distribution_counts.get(letter, 0)}
            for letter in ('A', 'B', 'C', 'D', 'F')
        ]
        finalized_count = finalized_grades.count()
        pass_count = finalized_grades.filter(total_grade__gte=60).count()
        fail_count = finalized_count - pass_count

        student_scope = students
        transaction_payments = PaymentTransaction.objects.filter(student__in=student_scope)
        manual_payments = ManualPayment.objects.filter(student__in=student_scope)

        def payment_totals(queryset, status_value):
            totals = queryset.filter(status=status_value).aggregate(
                count=Count('id'),
                amount=Sum('amount'),
            )
            return {
                'count': totals['count'] or 0,
                'total': float(totals['amount'] or 0),
            }

        transaction_totals = {
            'approved': payment_totals(transaction_payments, 'VERIFIED'),
            'pending': payment_totals(transaction_payments, 'PENDING'),
            'rejected': payment_totals(transaction_payments, 'REJECTED'),
        }
        manual_totals = {
            'approved': payment_totals(manual_payments, 'Approved'),
            'pending': payment_totals(manual_payments, 'Pending'),
            'rejected': payment_totals(manual_payments, 'Rejected'),
        }
        payments = {
            status_value: {
                'count': transaction_totals[status_value]['count'] + manual_totals[status_value]['count'],
                'total': transaction_totals[status_value]['total'] + manual_totals[status_value]['total'],
            }
            for status_value in ('approved', 'pending', 'rejected')
        }

        course_ids = set(courses.values_list('id', flat=True))
        student_ids = set(students.values_list('id', flat=True))
        add_drop_counts = {'add': 0, 'drop': 0}
        audit_rows = AuditLog.objects.filter(
            entity_type='CourseEnrollment',
            action__in=('REGISTRAR_COURSE_ADD', 'REGISTRAR_COURSE_DROP'),
        ).values_list('action', 'entity_id')
        for action, entity_id in audit_rows.iterator():
            student_text, separator, course_text = str(entity_id).partition(':')
            if not separator:
                continue
            try:
                belongs_to_scope = (
                    int(student_text) in student_ids
                    and int(course_text) in course_ids
                )
            except ValueError:
                continue
            if belongs_to_scope:
                add_drop_counts['add' if action.endswith('_ADD') else 'drop'] += 1

        slips = RegistrationSlip.objects.filter(student__in=students)
        if academic_year is not None:
            slips = slips.filter(academic_year=academic_year)
        if semester is not None:
            slips = slips.filter(semester=semester)
        slip_counts = {
            row['status']: row['count']
            for row in slips.values('status').annotate(count=Count('id'))
        }

        return Response({
            'generated_at': timezone.now().isoformat(),
            'requester_role': user.role,
            'scope': {
                'department': department or None,
                'label': department or 'College-wide',
            },
            'filters': {
                'program': program or None,
                'academic_year': academic_year,
                'semester': semester,
            },
            'enrollment_by_program': enrollment_programs,
            'grades': {
                'distribution': grade_distribution,
                'finalized_count': finalized_count,
                'pass_count': pass_count,
                'fail_count': fail_count,
                'pass_rate': round(pass_count * 100 / finalized_count, 1) if finalized_count else 0,
                'fail_rate': round(fail_count * 100 / finalized_count, 1) if finalized_count else 0,
            },
            'payments': payments,
            'registration': {
                'course_count': courses.count(),
                'current_enrollments': grades.count(),
                'add_count': add_drop_counts['add'],
                'drop_count': add_drop_counts['drop'],
                'slips': {
                    status_value: slip_counts.get(status_value, 0)
                    for status_value in (
                        'draft', 'submitted_to_student', 'submitted_to_registrar',
                        'approved', 'rejected',
                    )
                },
            },
        })


# ---------- COURSE MATERIAL ----------
class CourseMaterialViewSet(BaseViewSet):
    serializer_class = CourseMaterialSerializer
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get_queryset(self):
        user = self.request.user
        qs = CourseMaterial.objects.all().order_by('-uploaded_at')
        if not user.is_authenticated:
            return qs.none()
        if user.role == 'INSTRUCTOR':
            return qs.filter(course__instructor=user)
        if user.role == 'STUDENT':
            return qs.filter(course_id__in=_student_course_ids(user))
        return qs


# ---------- ANNOUNCEMENT ----------
class AnnouncementViewSet(BaseViewSet):
    queryset = Announcement.objects.none()
    serializer_class = AnnouncementSerializer

    def get_queryset(self):
        user = self.request.user
        queryset = Announcement.objects.all().order_by('-posted_at')
        if user.role in ('STUDENT', 'INSTRUCTOR', 'DEPARTMENT_HEAD'):
            return queryset.filter(
                Q(recipient=user)
                | Q(recipient__isnull=True, target_role='ALL')
                | Q(recipient__isnull=True, target_role=user.role)
            )
        return queryset


def _calendar_event_announcement_content(event):
    return (
        f"{event.event_type.replace('_', ' ').title()} · "
        f"{event.start_date:%b %d, %Y} – {event.end_date:%b %d, %Y}\n"
        f"Academic year {event.academic_year}, Semester {event.semester}."
    )


class AcademicCalendarEventViewSet(BaseViewSet):
    serializer_class = AcademicCalendarEventSerializer

    def get_permissions(self):
        if self.action in ('list', 'retrieve'):
            return [permissions.IsAuthenticated()]
        return [IsRegistrar()]

    def get_queryset(self):
        user = self.request.user
        queryset = AcademicCalendarEvent.objects.all()
        if user.role == 'REGISTRAR':
            return queryset
        if user.role in ('STUDENT', 'INSTRUCTOR', 'DEPARTMENT_HEAD'):
            return queryset.filter(is_published=True)
        return queryset.none()

    def perform_update(self, serializer):
        event = serializer.save()
        if event.is_published:
            event.announcements.update(
                title=event.title,
                content=_calendar_event_announcement_content(event),
            )

    @action(detail=True, methods=['post'])
    def broadcast(self, request, pk=None):
        with transaction.atomic():
            event = self.get_object()
            event = AcademicCalendarEvent.objects.select_for_update().get(pk=event.pk)
            if not event.is_published:
                event.is_published = True
                event.published_at = timezone.now()
                event.published_by = request.user
                event.save(update_fields=['is_published', 'published_at', 'published_by'])

                posted_by = request.user.full_name or request.user.username
                Announcement.objects.bulk_create([
                    Announcement(
                        course_title='Academic Calendar',
                        title=event.title,
                        content=_calendar_event_announcement_content(event),
                        posted_by=posted_by,
                        target_role=role,
                        calendar_event=event,
                    )
                    for role in ('STUDENT', 'INSTRUCTOR', 'DEPARTMENT_HEAD')
                ])
                AuditLog.objects.create(
                    user=request.user,
                    user_name=posted_by,
                    user_role=request.user.role,
                    action='BROADCAST',
                    entity_type='AcademicCalendarEvent',
                    entity_id=str(event.pk),
                    ip_address=request.META.get('REMOTE_ADDR'),
                    description=f'Broadcast academic calendar event "{event.title}" to students, instructors, and department heads.',
                )

        return Response(self.get_serializer(event).data)


# ---------- ASSIGNMENT ----------
class AssignmentViewSet(BaseViewSet):
    serializer_class = AssignmentSerializer

    def get_queryset(self):
        user = self.request.user
        qs = Assignment.objects.all()
        if not user.is_authenticated:
            return qs.none()
        if user.role == 'INSTRUCTOR':
            return qs.filter(course__instructor=user)
        if user.role == 'STUDENT':
            return qs.filter(course_id__in=_student_course_ids(user))
        return qs


# ---------- SUBMISSION ----------
class SubmissionViewSet(BaseViewSet):
    serializer_class = SubmissionSerializer
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    permission_classes = [permissions.IsAuthenticated]

    def create(self, request, *args, **kwargs):
        if getattr(request.user, 'role', None) != 'STUDENT':
            return Response(
                {'error': 'Only students can submit assignments.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        return super().create(request, *args, **kwargs)

    def get_queryset(self):
        user = self.request.user
        qs = Submission.objects.all()
        if not user.is_authenticated:
            return qs.none()
        if user.role == 'STUDENT':
            return qs.filter(student=user)
        if user.role == 'INSTRUCTOR':
            return qs.filter(course__instructor=user)
        return qs

    def perform_create(self, serializer):
        if getattr(self.request.user, 'role', None) != 'STUDENT':
            raise DRFValidationError({'error': 'Only students can submit assignments.'})

        assignment = serializer.validated_data.get('assignment')
        if assignment is None:
            raise DRFValidationError({'assignment': 'This field is required.'})

        file = self.request.FILES.get('file')
        if file and not serializer.validated_data.get('file_name'):
            serializer.validated_data['file_name'] = file.name
        serializer.save(
            student=self.request.user,
            student_name=self.request.user.full_name,
            course=assignment.course,
            assignment_title=assignment.title,
        )


# ---------- QUESTION ----------
class QuestionViewSet(BaseViewSet):
    queryset = Question.objects.all()
    serializer_class = QuestionSerializer

    def create(self, request, *args, **kwargs):
        import sys
        print("=" * 60, file=sys.stderr)
        print("[ExamViewSet.create] PAYLOAD:", dict(request.data), file=sys.stderr)
        print("=" * 60, file=sys.stderr)
        return super().create(request, *args, **kwargs)


# ---------- EXAM ----------
class ExamViewSet(BaseViewSet):
    serializer_class = ExamSerializer

    def get_queryset(self):
        user = self.request.user
        qs = Exam.objects.all().order_by('-created_at')
        if not user.is_authenticated:
            return qs.none()

        if user.role == 'INSTRUCTOR':
            return qs.filter(course__instructor=user)

        if user.role == 'STUDENT':
            dept = (getattr(user, 'department', None) or '').strip()
            enrolled = _student_course_ids(user)

            if dept:
                return qs.filter(
                    Q(course_id__in=enrolled) | Q(course__department__iexact=dept),
                    is_pushed=True,
                ).distinct()

            return qs.filter(course_id__in=enrolled, is_pushed=True)

        return qs

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def submit_attempt(self, request, pk=None):
        exam = self.get_object()
        student = request.user

        if student.role != 'STUDENT':
            return Response({'error': 'Only students can submit exam attempts'}, status=status.HTTP_403_FORBIDDEN)

        serializer = ExamAttemptSerializer(data={
            'exam': exam.id,
            'exam_title': exam.exam_title,
            'student': student.id,
            'student_name': student.full_name,
            'answers': request.data.get('answers', {}),
            'status': 'SUBMITTED',
            'submitted_at': timezone.now()
        })

        if serializer.is_valid():
            attempt = serializer.save()
            return Response(serializer.data)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def push(self, request, pk=None):
        exam = self.get_object()
        is_pushed = bool(request.data.get('is_pushed', True))

        exam.is_pushed = is_pushed
        exam.status = 'ACTIVE' if is_pushed else 'DRAFT'
        if is_pushed:
            exam.pushed_at = timezone.now()
            if not exam.created_by:
                exam.created_by = request.user.full_name
        else:
            exam.pushed_at = None
        exam.save()

        return Response(self.get_serializer(exam).data)


# ---------- EXAM ATTEMPT ----------
class ExamAttemptViewSet(BaseViewSet):
    serializer_class = ExamAttemptSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        qs = ExamAttempt.objects.all().order_by('-submitted_at')
        user = self.request.user
        if user.role == 'STUDENT':
            return qs.filter(student=user, status='SUBMITTED')
        if user.role == 'INSTRUCTOR':
            return qs.filter(exam__course__instructor=user)
        return qs


# ---------- GRADE ----------
class GradeViewSet(BaseViewSet):
    serializer_class = GradeSerializer

    def get_queryset(self):
        user = self.request.user
        qs = Grade.objects.all()
        if not user.is_authenticated:
            return qs.none()
        if user.role == 'STUDENT':
            student_grades = qs.filter(student=user)
            released_semesters = Q(pk__in=[])
            semester_pairs = student_grades.values_list(
                'course__academic_year', 'course__semester',
            ).distinct()
            for academic_year, semester in semester_pairs:
                state = _semester_result_state(user, academic_year, semester)
                if state['complete']:
                    released_semesters |= Q(
                        course__academic_year=academic_year,
                        course__semester=semester,
                    )
            return student_grades.filter(
                status__in=('SUBMITTED', 'APPROVED'),
            ).filter(released_semesters).order_by(
                'course__academic_year', 'course__semester', 'course_code',
            )
        if user.role == 'INSTRUCTOR':
            return qs.filter(course__instructor=user)
        return qs

    @action(
        detail=False,
        methods=['get'],
        url_path='semester-report',
        permission_classes=[permissions.IsAuthenticated],
    )
    def semester_report(self, request):
        if request.user.role == 'STUDENT':
            student = request.user
            academic_year = request.query_params.get('academic_year') or student.academic_year
            semester = request.query_params.get('semester') or student.semester
        elif request.user.role == 'REGISTRAR':
            student_id = request.query_params.get('student_id')
            try:
                student = User.objects.get(pk=int(student_id), role='STUDENT')
            except (TypeError, ValueError, User.DoesNotExist):
                raise DRFValidationError({'student_id': 'A valid student_id is required.'})
            academic_year = request.query_params.get('academic_year')
            semester = request.query_params.get('semester')
        else:
            return Response(
                {'detail': 'Only students and Registrars can view official semester reports.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        try:
            academic_year = int(academic_year)
            semester = int(semester)
        except (TypeError, ValueError):
            raise DRFValidationError({
                'academic_year': 'Academic year and semester are required.',
            })
        if academic_year < 1 or semester not in (1, 2):
            raise DRFValidationError({
                'semester': 'Provide a positive academic year and semester 1 or 2.',
            })

        state = _semester_result_state(student, academic_year, semester)
        registrar = _active_registrar()
        locked = not state['complete'] or registrar is None
        reason = state['reason']
        if not state['complete']:
            reason = state['reason']
        elif registrar is None:
            reason = 'Exactly one active Registrar with a full name must be designated before the official report can be released.'
        _audit_academic_record(
            request,
            'LOCKED' if locked else 'RELEASED',
            'OfficialSemesterReport',
            f'{student.pk}:{academic_year}:{semester}',
            f'Official semester report {("locked" if locked else "released")} for '
            f'{student.full_name}, academic year {academic_year}, semester {semester}. '
            f'{reason}',
        )
        return Response({
            'student_id': student.pk,
            'academic_year': academic_year,
            'semester': semester,
            'locked': locked,
            'reason': reason,
            'grades': GradeSerializer(state['grades'], many=True).data if not locked else [],
            'signature': None if locked else {
                'registrar_name': registrar.full_name,
                'role': 'Registrar',
                'signed_at': timezone.now().isoformat(),
            },
        })

    @action(
        detail=False,
        methods=['post'],
        url_path='audit-export',
        permission_classes=[permissions.IsAuthenticated],
    )
    def audit_export(self, request):
        if request.user.role == 'STUDENT':
            student = request.user
        elif request.user.role == 'REGISTRAR':
            try:
                student = User.objects.get(
                    pk=int(request.data.get('student_id')),
                    role='STUDENT',
                )
            except (TypeError, ValueError, User.DoesNotExist):
                raise DRFValidationError({'student_id': 'A valid student_id is required.'})
        else:
            return Response(
                {'detail': 'Only students and Registrars can export official semester reports.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        try:
            academic_year = int(request.data.get('academic_year'))
            semester = int(request.data.get('semester'))
        except (TypeError, ValueError):
            raise DRFValidationError({'detail': 'Academic year and semester are required.'})
        if academic_year < 1 or semester not in (1, 2):
            raise DRFValidationError({'detail': 'Provide a positive academic year and semester 1 or 2.'})

        state = _semester_result_state(student, academic_year, semester)
        registrar = _active_registrar()
        if not state['complete'] or registrar is None:
            reason = state['reason'] or (
                'Exactly one active Registrar with a full name must be designated before export.'
            )
            _audit_academic_record(
                request, 'LOCKED', 'OfficialSemesterReport',
                f'{student.pk}:{academic_year}:{semester}',
                f'Official semester report export locked for {student.full_name}: {reason}',
            )
            return Response(
                {'locked': True, 'reason': reason},
                status=status.HTTP_403_FORBIDDEN,
            )
        _audit_academic_record(
            request, 'EXPORT', 'OfficialSemesterReport',
            f'{student.pk}:{academic_year}:{semester}',
            f'Exported official semester report for {student.full_name}, academic year '
            f'{academic_year}, semester {semester}, signed by {registrar.full_name}.',
        )
        return Response({'recorded': True})

    @action(
        detail=True,
        methods=['post'],
        url_path='submit-result',
        permission_classes=[IsInstructor],
    )
    @transaction.atomic
    def submit_result(self, request, pk=None):
        grade = self.get_object()
        if grade.status not in ('CALCULATED', 'RETURNED'):
            return Response(
                {'error': f"Only CALCULATED or RETURNED grades can be submitted. Current status: {grade.status}."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        score_fields = (
            ('continuous_assessment_score', 50),
            ('mid_exam_score', 20),
            ('final_exam_score', 30),
        )
        scores = []
        for field, maximum in score_fields:
            try:
                score = float(getattr(grade, field))
            except (TypeError, ValueError):
                return Response(
                    {'error': f'{field} must be a valid number.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if not math.isfinite(score) or score < 0 or score > maximum:
                return Response(
                    {'error': f'{field} must be between 0 and {maximum}.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            scores.append(score)

        total_grade = sum(scores)
        if total_grade > 100:
            return Response(
                {'error': 'The combined grade components cannot exceed 100.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        grade.total_grade = total_grade
        grade.status = 'SUBMITTED'
        grade.save(update_fields=['total_grade', 'status', 'letter_grade', 'grade_point', 'updated_at'])
        AuditLog.objects.create(
            user=request.user,
            user_name=request.user.full_name or request.user.username,
            user_role=request.user.role,
            action='SUBMIT_GRADE_RESULT',
            entity_type='Grade',
            entity_id=str(grade.pk),
            ip_address=request.META.get('REMOTE_ADDR'),
            description=(
                f"Submitted final result for {grade.student_name} in "
                f"{grade.course_code}: {grade.total_grade} ({grade.letter_grade})."
            ),
        )
        return Response(GradeSerializer(grade).data)

    def _lock_if_approved(self):
        grade = self.get_object()
        if grade.status == 'APPROVED':
            return Response(
                {'error': 'This grade is APPROVED and locked. Contact the registrar to amend.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        return None

    def update(self, request, *args, **kwargs):
        denied = self._lock_if_approved()
        if denied:
            return denied
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        denied = self._lock_if_approved()
        if denied:
            return denied
        return super().partial_update(request, *args, **kwargs)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def approve(self, request, pk=None):
        grade = self.get_object()
        user = request.user

        if user.role not in ('REGISTRAR', 'DEAN', 'DEPARTMENT_HEAD'):
            return Response(
                {'error': 'Only a Registrar, Dean, or Department Head can approve grades.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        if grade.status == 'APPROVED':
            return Response({'error': 'This grade is already APPROVED.'}, status=status.HTTP_400_BAD_REQUEST)

        if grade.status != 'SUBMITTED':
            return Response(
                {'error': f'Only SUBMITTED grades can be approved. Current status: {grade.status}.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        grade.status = 'APPROVED'
        grade.save()
        # Ensure the student has a transcript record
        sync_student_transcript(
            grade.student,
            issued_by=user.full_name or user.username,
        )
        return Response({'message': 'Grade approved'})

def sync_student_transcript(student, issued_by=None, approve=False):
    import hashlib

    approved_grades = list(
        Grade.objects.filter(student=student, status='APPROVED').order_by('semester', 'course_code')
    )
    total_credits = sum(int(g.credit_hours or 0) for g in approved_grades)
    weighted_points = sum(
        float(g.grade_point or 0) * int(g.credit_hours or 0) for g in approved_grades
    )
    cgpa = round(weighted_points / total_credits, 2) if total_credits > 0 else 0.0

    transcript, _ = Transcript.objects.get_or_create(
        student=student,
        defaults={
            'student_name': student.full_name or student.username,
            'cgpa': cgpa,
            'total_credits': total_credits,
        },
    )

    payload = '|'.join(
        f"{g.course_code}:{g.credit_hours}:{g.letter_grade}:{g.grade_point}:{g.semester}"
        for g in approved_grades
    )
    digest_input = f"{student.id}|{student.student_id or ''}|{transcript.verification_code}|{total_credits}|{cgpa:.2f}|{payload}"
    doc_hash = hashlib.sha256(digest_input.encode('utf-8')).hexdigest()

    transcript.student_name = student.full_name or student.username
    transcript.total_credits = total_credits
    transcript.cgpa = cgpa
    transcript.document_hash = doc_hash
    if approve:
        transcript.is_approved = True
    if issued_by:
        transcript.issued_by = issued_by
    transcript.save()
    transcript.grades.set(approved_grades)

    if User.objects.filter(pk=student.pk).exists():
        student.cgpa = cgpa
        student.save(update_fields=['cgpa'])

    return transcript, approved_grades
# ---------- TRANSCRIPT ----------
class TranscriptViewSet(BaseViewSet):
    serializer_class = TranscriptSerializer

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return Transcript.objects.none()
        if user.role == 'STUDENT':
            academic_year = user.academic_year
            if (
                academic_year is None
                or not _academic_year_result_state(user, academic_year)['complete']
                or _active_registrar() is None
            ):
                return Transcript.objects.none()
            Transcript.objects.get_or_create(
                student=user,
                defaults={
                    'student_name': user.full_name or user.username,
                    'cgpa': user.cgpa or 0.0,
                    'total_credits': 0,
                },
            )
            return Transcript.objects.filter(student=user)
        return Transcript.objects.all()

    @action(
        detail=False,
        methods=['get'],
        url_path='official',
        permission_classes=[permissions.IsAuthenticated],
    )
    def official(self, request):
        if request.user.role == 'STUDENT':
            student = request.user
            academic_year = request.query_params.get('academic_year') or student.academic_year
        elif request.user.role == 'REGISTRAR':
            student_id = request.query_params.get('student_id')
            try:
                student = User.objects.get(pk=int(student_id), role='STUDENT')
            except (TypeError, ValueError, User.DoesNotExist):
                raise DRFValidationError({'student_id': 'A valid student_id is required.'})
            academic_year = request.query_params.get('academic_year')
        else:
            return Response(
                {'detail': 'Only students and Registrars can view official transcripts.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        try:
            academic_year = int(academic_year)
        except (TypeError, ValueError):
            raise DRFValidationError({'academic_year': 'A valid academic year is required.'})
        if academic_year < 1:
            raise DRFValidationError({'academic_year': 'Academic year must be positive.'})

        state = _academic_year_result_state(student, academic_year)
        registrar = _active_registrar()
        locked = not state['complete'] or registrar is None
        reason = state['reason']
        if state['complete'] and registrar is None:
            reason = 'Exactly one active Registrar with a full name must be designated before the official transcript can be released.'
        _audit_academic_record(
            request,
            'LOCKED' if locked else 'RELEASED',
            'OfficialTranscript',
            f'{student.pk}:{academic_year}',
            f'Official transcript {("locked" if locked else "released")} for '
            f'{student.full_name}, academic year {academic_year}. {reason}',
        )
        return Response({
            'student_id': student.pk,
            'academic_year': academic_year,
            'locked': locked,
            'reason': reason,
            'grades': GradeSerializer(state['grades'], many=True).data if not locked else [],
            'signature': None if locked else {
                'registrar_name': registrar.full_name,
                'role': 'Registrar',
                'signed_at': timezone.now().isoformat(),
            },
        })

    @action(
        detail=False,
        methods=['post'],
        url_path='audit-export',
        permission_classes=[permissions.IsAuthenticated],
    )
    def audit_export(self, request):
        if request.user.role == 'STUDENT':
            student = request.user
        elif request.user.role == 'REGISTRAR':
            try:
                student = User.objects.get(
                    pk=int(request.data.get('student_id')),
                    role='STUDENT',
                )
            except (TypeError, ValueError, User.DoesNotExist):
                raise DRFValidationError({'student_id': 'A valid student_id is required.'})
        else:
            return Response(
                {'detail': 'Only students and Registrars can export official transcripts.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        try:
            academic_year = int(request.data.get('academic_year'))
        except (TypeError, ValueError):
            raise DRFValidationError({'academic_year': 'A valid academic year is required.'})
        if academic_year < 1:
            raise DRFValidationError({'academic_year': 'Academic year must be positive.'})

        state = _academic_year_result_state(student, academic_year)
        registrar = _active_registrar()
        if not state['complete'] or registrar is None:
            reason = state['reason'] or (
                'Exactly one active Registrar with a full name must be designated before export.'
            )
            _audit_academic_record(
                request, 'LOCKED', 'OfficialTranscript',
                f'{student.pk}:{academic_year}',
                f'Official transcript export locked for {student.full_name}: {reason}',
            )
            return Response(
                {'locked': True, 'reason': reason},
                status=status.HTTP_403_FORBIDDEN,
            )
        _audit_academic_record(
            request, 'EXPORT', 'OfficialTranscript',
            f'{student.pk}:{academic_year}',
            f'Exported official transcript for {student.full_name}, academic year '
            f'{academic_year}, signed by {registrar.full_name}.',
        )
        return Response({'recorded': True})

    @action(detail=False, methods=['get'], url_path='download',
            permission_classes=[permissions.IsAuthenticated])
    def download_pdf(self, request):
        user = request.user
        if user.role != 'STUDENT':
            return Response(
                {'error': 'Only students can download their official transcript.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        # BR-05 fee lock — server-side
        if (user.outstanding_fees or 0) > 0:
            _audit_academic_record(
                request, 'LOCKED', 'OfficialTranscript', user.pk,
                f'Transcript export locked for {user.full_name}: outstanding fees.',
            )
            return Response(
                {'error': 'Transcript locked: outstanding fees. Clear balance first (BR-05).'},
                status=status.HTTP_403_FORBIDDEN,
            )

        academic_year = request.query_params.get('academic_year') or user.academic_year
        try:
            academic_year = int(academic_year)
        except (TypeError, ValueError):
            raise DRFValidationError({'academic_year': 'A valid academic year is required.'})
        if academic_year < 1:
            raise DRFValidationError({'academic_year': 'Academic year must be positive.'})
        state = _academic_year_result_state(user, academic_year)
        registrar = _active_registrar()
        if not state['complete'] or registrar is None:
            reason = state['reason'] or (
                'Exactly one active Registrar with a full name must be designated before the official transcript can be released.'
            )
            _audit_academic_record(
                request, 'LOCKED', 'OfficialTranscript',
                f'{user.pk}:{academic_year}',
                f'Transcript export locked for {user.full_name}, academic year {academic_year}: {reason}',
            )
            return Response(
                {'error': f'Transcript locked: {reason}', 'locked': True, 'reason': reason},
                status=status.HTTP_403_FORBIDDEN,
            )

        transcript, _ = Transcript.objects.get_or_create(
            student=user,
            defaults={
                'student_name': user.full_name or user.username,
                'cgpa': user.cgpa or 0.0,
                'total_credits': 0,
            },
        )
        grades = state['grades']
        if not grades:
            return Response(
                {'error': 'No finalized grades are available for this academic year.'},
                status=status.HTTP_404_NOT_FOUND,
            )

        from reportlab.pdfgen import canvas
        from reportlab.lib.pagesizes import A4
        from reportlab.lib.units import cm
        import io

        buf = io.BytesIO()
        c = canvas.Canvas(buf, pagesize=A4)
        w, h = A4

        # Header
        c.setFont('Helvetica-Bold', 15)
        c.drawCentredString(w / 2, h - 2 * cm, 'MEKDELA AMBA UNIVERSITY')
        c.setFont('Helvetica', 10)
        c.drawCentredString(
            w / 2, h - 2.6 * cm,
            f'OFFICIAL ACADEMIC TRANSCRIPT — {academic_year}',
        )

        # Student block
        c.setFont('Helvetica-Bold', 10)
        c.drawString(2 * cm, h - 4 * cm, 'Student Information')
        c.setFont('Helvetica', 10)
        c.drawString(2 * cm, h - 4.6 * cm, f'Name:        {user.full_name or user.username}')
        c.drawString(2 * cm, h - 5.1 * cm, f'Student ID:  {user.student_id or "-"}')
        c.drawString(2 * cm, h - 5.6 * cm, f'Department:  {user.department or "-"}')
        c.drawString(2 * cm, h - 6.1 * cm, f'Program:     {user.program or "-"}')
        c.drawString(2 * cm, h - 6.6 * cm, f'CGPA:        {user.cgpa or 0:.2f} / 4.00')

        # Table header
        c.setFont('Helvetica-Bold', 9)
        c.drawString(2 * cm, h - 8 * cm, 'Code')
        c.drawString(4 * cm, h - 8 * cm, 'Course Title')
        c.drawRightString(11 * cm, h - 8 * cm, 'Cr')
        c.drawRightString(13 * cm, h - 8 * cm, 'Grade')
        c.drawRightString(15 * cm, h - 8 * cm, 'GP')
        c.line(2 * cm, h - 8.2 * cm, 18 * cm, h - 8.2 * cm)

        y = h - 9 * cm
        c.setFont('Helvetica', 9)
        total_credits = 0
        for g in grades:
            if y < 3 * cm:
                c.showPage()
                y = h - 3 * cm
                c.setFont('Helvetica', 9)
            c.drawString(2 * cm, y, g.course_code or '-')
            c.drawString(4 * cm, y, (g.course_title or '-')[:42])
            c.drawRightString(11 * cm, y, str(g.credit_hours or 0))
            c.drawRightString(13 * cm, y, g.letter_grade or '-')
            c.drawRightString(15 * cm, y, f'{g.grade_point or 0:.2f}')
            total_credits += g.credit_hours or 0
            y -= 0.5 * cm

        transcript.total_credits = total_credits
        transcript.save(update_fields=['total_credits'])

        if y < 4.5 * cm:
            c.showPage()
            y = h - 3 * cm

        # Totals + footer
        y -= 0.5 * cm
        c.setFont('Helvetica-Bold', 10)
        c.drawString(2 * cm, y, f'Total Credits: {total_credits}')
        y -= 1 * cm
        c.setFont('Helvetica', 8)
        c.drawString(2 * cm, y, f'Verification Code: {transcript.verification_code}')
        c.drawString(2 * cm, y - 0.5 * cm,
                     f'Verify at: {request.build_absolute_uri("/api/transcripts/verify/")}'
                     f'{transcript.verification_code}/')
        c.drawString(2 * cm, y - 1 * cm,
                     f'Issued: {transcript.generated_date.date() if transcript.generated_date else timezone.localdate()}')
        y -= 2 * cm
        c.setFont('Helvetica-Bold', 10)
        c.drawString(2 * cm, y, f'Digitally signed by: {registrar.full_name}')
        c.setFont('Helvetica', 8)
        c.drawString(2 * cm, y - 0.5 * cm, f'Active Registrar · {timezone.now().isoformat()}')
        transcript.issued_by = registrar.full_name or registrar.username
        transcript.save(update_fields=['total_credits', 'issued_by'])

        c.showPage()
        c.save()
        buf.seek(0)

        _audit_academic_record(
            request, 'EXPORT', 'OfficialTranscript',
            f'{user.pk}:{academic_year}',
            f'Exported signed official transcript for {user.full_name}, academic year {academic_year}, '
            f'signed by {registrar.full_name}.',
        )
        response = HttpResponse(buf.getvalue(), content_type='application/pdf')
        response['Content-Disposition'] = (
            f'attachment; filename="transcript-{user.student_id or user.id}-{academic_year}.pdf"'
        )
        return response

    @action(detail=False, methods=['get'], url_path=r'verify/(?P<code>[^/.]+)',
            permission_classes=[permissions.AllowAny])
    def verify_by_code(self, request, code=None):
        t = Transcript.objects.select_related('student').filter(verification_code=code).first()
        if not t:
            return Response({'valid': False, 'reason': 'Unknown verification code.'}, status=404)
        return Response({
            'valid': True,
            'student_name': t.student.full_name,
            'student_id': t.student.student_id,
            'cgpa': float(t.student.cgpa or 0),
            'total_credits': t.total_credits,
            'issued_date': str(t.generated_date.date() if t.generated_date else ''),
        })

# ---------- ATTENDANCE RECORD ----------
class AttendanceRecordViewSet(BaseViewSet):
    serializer_class = AttendanceRecordSerializer

    def get_queryset(self):
        user = self.request.user
        qs = AttendanceRecord.objects.all()
        if not user.is_authenticated:
            return qs.none()
        if user.role == 'INSTRUCTOR':
            return qs.filter(course__instructor=user)
        if user.role == 'STUDENT':
            return qs.filter(student=user)
        return qs


# ============================================================================
# LIVE ATTENDANCE CHECK-IN
# ============================================================================

ATTENDANCE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'


def _generate_attendance_code():
    return ''.join(secrets.choice(ATTENDANCE_CODE_ALPHABET) for _ in range(6))


def _can_manage_course(user, course):
    if user.role in ('ADMIN', 'REGISTRAR'):
        return True
    if user.role == 'INSTRUCTOR':
        return course.instructor_id == user.id
    if user.role == 'DEPARTMENT_HEAD':
        return (user.department or '').strip().lower() == (course.department or '').strip().lower()
    return False


def _ensure_attendance_records(course):
    student_ids = (
        Grade.objects.filter(course=course, student__role='STUDENT')
        .values_list('student_id', flat=True)
        .distinct()
    )
    for student in User.objects.filter(id__in=list(student_ids)):
        AttendanceRecord.objects.get_or_create(
            student=student,
            course=course,
            defaults={
                'student_name': student.full_name or student.username,
                'course_code': course.course_code,
            },
        )


def _finalize_attendance_session(session):
    if session.totals_applied:
        return

    checked_in_ids = set(session.check_ins.values_list('student_id', flat=True))
    for record in AttendanceRecord.objects.filter(course=session.course):
        record.total_sessions += 1
        if record.student_id in checked_in_ids:
            record.attended_sessions += 1
        record.save()

    session.totals_applied = True
    session.save(update_fields=['totals_applied'])


class AttendanceSessionViewSet(BaseViewSet):
    serializer_class = AttendanceSessionSerializer

    def get_queryset(self):
        user = self.request.user
        qs = AttendanceSession.objects.all().order_by('-started_at')
        if not user.is_authenticated:
            return qs.none()

        if user.role == 'STUDENT':
            course_ids = set(
                Grade.objects.filter(student=user).values_list('course_id', flat=True)
            )
            return qs.filter(Q(course_id__in=course_ids) | Q(check_ins__student=user)).distinct()

        if user.role == 'INSTRUCTOR':
            return qs.filter(Q(instructor=user) | Q(course__instructor=user)).distinct()

        if user.role == 'DEPARTMENT_HEAD':
            dept = (getattr(user, 'department', None) or '').strip()
            if not dept:
                return qs.none()
            return qs.filter(course__department__iexact=dept)

        return qs

    def _deny_students(self):
        if self.request.user.role == 'STUDENT':
            return Response(
                {'error': 'Only instructors and academic staff can manage attendance sessions.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        return None

    def create(self, request, *args, **kwargs):
        denied = self._deny_students()
        if denied:
            return denied
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        denied = self._deny_students()
        if denied:
            return denied
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        denied = self._deny_students()
        if denied:
            return denied
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        denied = self._deny_students()
        if denied:
            return denied
        return super().destroy(request, *args, **kwargs)

    @action(detail=False, methods=['post'], url_path='open')
    def open_session(self, request):
        if request.user.role not in ('INSTRUCTOR', 'DEPARTMENT_HEAD', 'ADMIN', 'REGISTRAR'):
            return Response(
                {'error': 'Only instructors and academic staff can open a session.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        course_id = request.data.get('course') or request.data.get('courseId')
        if not course_id:
            return Response({'error': 'course is required.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            course = Course.objects.get(pk=course_id)
        except (Course.DoesNotExist, ValueError, TypeError):
            return Response({'error': 'Course not found.'}, status=status.HTTP_404_NOT_FOUND)

        if not _can_manage_course(request.user, course):
            return Response(
                {'error': 'You are not allowed to open attendance for this course.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        try:
            duration_minutes = int(request.data.get('duration_minutes', 15))
        except (TypeError, ValueError):
            duration_minutes = 15
        duration_minutes = max(1, min(duration_minutes, 120))

        try:
            late_after_minutes = int(request.data.get('late_after_minutes', 10))
        except (TypeError, ValueError):
            late_after_minutes = 10
        late_after_minutes = max(0, min(late_after_minutes, duration_minutes))

        for stale in AttendanceSession.objects.filter(course=course, status='OPEN'):
            stale.status = 'CLOSED'
            stale.ended_at = timezone.now()
            stale.save(update_fields=['status', 'ended_at'])
            _finalize_attendance_session(stale)

        code = _generate_attendance_code()
        for _ in range(25):
            if not AttendanceSession.objects.filter(status='OPEN', check_in_code=code).exists():
                break
            code = _generate_attendance_code()

        session = AttendanceSession.objects.create(
            course=course,
            course_code=course.course_code,
            course_title=course.course_title,
            instructor=request.user,
            instructor_name=request.user.full_name or request.user.username,
            title=(request.data.get('title') or 'Live Class Attendance')[:200],
            topic=request.data.get('topic') or '',
            location=(request.data.get('location') or '')[:100],
            expires_at=timezone.now() + timedelta(minutes=duration_minutes),
            check_in_code=code,
            late_after_minutes=late_after_minutes,
        )

        _ensure_attendance_records(course)

        return Response(
            self.get_serializer(session).data,
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=['post'], url_path='close')
    def close_session(self, request, pk=None):
        session = self.get_object()

        if not _can_manage_course(request.user, session.course):
            return Response(
                {'error': 'You are not allowed to close this session.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        if session.status == 'OPEN':
            session.status = 'CLOSED'
            session.ended_at = timezone.now()
            session.save(update_fields=['status', 'ended_at'])

        _finalize_attendance_session(session)
        return Response(self.get_serializer(session).data)

    @action(detail=False, methods=['post'], url_path='check-in')
    def check_in(self, request):
        if request.user.role != 'STUDENT':
            return Response(
                {'error': 'Only students can check in to a class session.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        code = str(request.data.get('code') or '').strip().upper()
        if not code:
            return Response({'error': 'Enter the check-in code.'}, status=status.HTTP_400_BAD_REQUEST)

        session = (
            AttendanceSession.objects
            .filter(check_in_code=code, status='OPEN')
            .order_by('-started_at')
            .first()
        )
        if session is None:
            return Response(
                {'error': 'Invalid or closed check-in code. Ask your instructor for the current code.'},
                status=status.HTTP_404_NOT_FOUND,
            )

        if session.expires_at <= timezone.now():
            session.status = 'CLOSED'
            session.ended_at = timezone.now()
            session.save(update_fields=['status', 'ended_at'])
            _finalize_attendance_session(session)
            return Response(
                {'error': 'This check-in window has expired. Ask your instructor to open a new session.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if session.check_ins.filter(student=request.user).exists():
            return Response(
                {'error': 'You have already checked in to this session.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        is_registered = Grade.objects.filter(
            student=request.user, course=session.course
        ).exists()
        if not is_registered:
            return Response(
                {'error': 'You are not registered for this course.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        record, _created = AttendanceRecord.objects.get_or_create(
            student=request.user,
            course=session.course,
            defaults={
                'student_name': request.user.full_name or request.user.username,
                'course_code': session.course_code,
            },
        )

        late_cutoff = session.started_at + timedelta(minutes=session.late_after_minutes)
        attendance_status = 'LATE' if timezone.now() > late_cutoff else 'PRESENT'

        forwarded = request.META.get('HTTP_X_FORWARDED_FOR', '')
        ip_address = (
                         forwarded.split(',')[0].strip()
                         if forwarded
                         else request.META.get('REMOTE_ADDR')
                     ) or None

        checkin = AttendanceCheckIn.objects.create(
            session=session,
            student=request.user,
            student_name=request.user.full_name or request.user.username,
            status=attendance_status,
            method='CODE',
            ip_address=ip_address,
        )

        return Response(
            {
                'message': (
                    f'Checked in successfully as {attendance_status.title()}. '
                    'Your ledger updates when the instructor closes the session.'
                ),
                'check_in': AttendanceCheckInSerializer(checkin).data,
                'session': {
                    'id': session.id,
                    'course_code': session.course_code,
                    'course_title': session.course_title,
                    'title': session.title,
                    'status': session.status,
                    'expires_at': session.expires_at,
                },
                'attendance': AttendanceRecordSerializer(record).data,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=['get'], url_path='active')
    def active(self, request):
        qs = self.get_queryset().filter(
            status='OPEN', expires_at__gt=timezone.now()
        )
        return Response(self.get_serializer(qs, many=True).data)

    @action(detail=True, methods=['get'], url_path='live')
    def live(self, request, pk=None):
        session = self.get_object()
        return Response(self.get_serializer(session).data)


# ---------- INSTRUCTOR EVALUATION ----------
class InstructorEvaluationViewSet(BaseViewSet):
    queryset = InstructorEvaluation.objects.all()
    serializer_class = InstructorEvaluationSerializer


# ---------- COURSE OUTLINE ----------
class CourseOutlineFormViewSet(BaseViewSet):
    queryset = CourseOutlineForm.objects.all()
    serializer_class = CourseOutlineFormSerializer


# ---------- LIBRARY RESOURCE ----------
class LibraryResourceViewSet(BaseViewSet):
    queryset = LibraryResource.objects.all()
    serializer_class = LibraryResourceSerializer
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def destroy(self, request, *args, **kwargs):
        resource = self.get_object()
        is_manager = request.user.is_superuser or getattr(request.user, 'role', None) in ('ADMIN', 'LIBRARY_STAFF')
        is_owner = (resource.uploaded_by or '').strip().casefold() == (request.user.full_name or '').strip().casefold()
        if not is_manager and not is_owner:
            return Response(
                {'error': 'Only the resource owner, library staff, or administrators can delete library resources.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        self.check_object_permissions(request, resource)
        self.perform_destroy(resource)
        return Response(status=status.HTTP_204_NO_CONTENT)

    def perform_create(self, serializer):
        serializer.save(uploaded_by=self.request.user.full_name)

    @action(detail=True, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def download(self, request, pk=None):
        resource = self.get_object()
        if not resource.file:
            return Response(
                {'error': 'This library resource has no uploaded file.'},
                status=status.HTTP_404_NOT_FOUND,
            )

        resource.downloads_count += 1
        resource.save(update_fields=['downloads_count'])
        return FileResponse(
            resource.file.open('rb'),
            as_attachment=True,
            filename=resource.file.name.rsplit('/', 1)[-1],
        )


# ---------- PAYMENT TRANSACTION ----------
class PaymentTransactionViewSet(BaseViewSet):
    serializer_class = PaymentTransactionSerializer

    def get_queryset(self):
        ...

    def get_queryset(self):
        user = self.request.user
        qs = PaymentTransaction.objects.all().order_by('-id')
        if not user.is_authenticated:
            return qs.none()
        if user.role == 'STUDENT':
            return qs.filter(student=user)
        return qs

    def perform_create(self, serializer):
        if self.request.user.role == 'STUDENT':
            serializer.save(student=self.request.user, status='PENDING')
        else:
            serializer.save()

    @action(detail=False, methods=['get'])
    def my_payments(self, request):
        qs = PaymentTransaction.objects.filter(student=request.user).order_by('-id')
        return Response(self.get_serializer(qs, many=True).data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def verify(self, request, pk=None):
        payment = self.get_object()

        if request.user.role not in ('ADMIN', 'REGISTRAR', 'FINANCE'):
            return Response(
                {'error': 'Only a registrar, admin, or finance officer can verify payments.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        if payment.status == 'VERIFIED':
            return Response({'error': 'Payment already verified.'}, status=status.HTTP_400_BAD_REQUEST)

        from django.db import transaction as db_tx

        with db_tx.atomic():
            payment.status = 'VERIFIED'
            payment.verified_by = request.user.full_name
            payment.save(update_fields=['status', 'verified_by'])

            student = getattr(payment, 'student', None)
            if student is not None:
                student.outstanding_fees = max(
                    0, (student.outstanding_fees or 0) - (payment.amount or 0)
                )
                student.save(update_fields=['outstanding_fees'])

        return Response({'message': 'Payment verified', 'payment_id': payment.id})


class ManualPaymentViewSet(viewsets.ModelViewSet):
    queryset = ManualPayment.objects.all()
    serializer_class = ManualPaymentSerializer
    permission_classes = [permissions.IsAuthenticated, IsStudent]
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    http_method_names = ['get', 'post', 'head', 'options']

    def get_queryset(self):
        queryset = ManualPayment.objects.select_related(
            'student', 'reviewed_by'
        ).order_by('-created_at')
        if self.request.user.role == 'STUDENT':
            return queryset.filter(student=self.request.user)
        if self.request.user.role == 'FINANCE_OFFICER':
            return queryset
        return queryset.none()

    def perform_create(self, serializer):
        serializer.save(student=self.request.user)

    @action(
        detail=False,
        methods=['get'],
        url_path='review-queue',
        permission_classes=[permissions.IsAuthenticated, IsFinanceOfficer],
    )
    def review_queue(self, request):
        queryset = ManualPayment.objects.select_related(
            'student', 'reviewed_by'
        ).order_by('-created_at')
        status_filter = request.query_params.get('status', '').strip()
        valid_statuses = {value for value, _ in ManualPayment.STATUS_CHOICES}
        if status_filter and status_filter != 'ALL':
            if status_filter not in valid_statuses:
                return Response(
                    {'status': f'Choose one of: {", ".join(sorted(valid_statuses))}.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            queryset = queryset.filter(status=status_filter)

        search = request.query_params.get('search', '').strip()
        if search:
            queryset = queryset.filter(
                Q(transaction_reference__icontains=search)
                | Q(fee_type__icontains=search)
                | Q(student__student_id__icontains=search)
                | Q(student__username__icontains=search)
                | Q(student__first_name__icontains=search)
                | Q(student__last_name__icontains=search)
                | Q(student__email__icontains=search)
            )
        return Response(self.get_serializer(queryset, many=True).data)

    @action(
        detail=True,
        methods=['get'],
        url_path='receipt',
        permission_classes=[permissions.IsAuthenticated, IsManualPaymentOwnerOrFinanceOfficer],
    )
    def receipt(self, request, pk=None):
        payment = self.get_object()
        if not payment.receipt:
            return Response(
                {'error': 'No receipt is attached to this payment.'},
                status=status.HTTP_404_NOT_FOUND,
            )
        download = request.query_params.get('download', '').lower() in ('1', 'true', 'yes')
        return FileResponse(
            payment.receipt.open('rb'),
            as_attachment=download,
            filename=payment.receipt.name.rsplit('/', 1)[-1],
        )

    @action(
        detail=True,
        methods=['post'],
        permission_classes=[permissions.IsAuthenticated, IsFinanceOfficer],
    )
    def approve(self, request, pk=None):
        payment = self.get_object()
        with transaction.atomic():
            payment = ManualPayment.objects.select_for_update().get(pk=payment.pk)
            if payment.status != 'Pending':
                return Response(
                    {'error': 'Only pending payments can be approved.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            payment.status = 'Approved'
            payment.reviewed_by = request.user
            payment.reviewed_at = timezone.now()
            payment.save(update_fields=['status', 'reviewed_by', 'reviewed_at', 'updated_at'])

            if payment.fee_type in ('Course Fee', 'Due Date Fee'):
                student = User.objects.select_for_update().get(pk=payment.student_id)
                student.outstanding_fees = max(
                    0,
                    (student.outstanding_fees or 0) - payment.amount,
                )
                student.save(update_fields=['outstanding_fees'])

            AuditLog.objects.create(
                user=request.user,
                user_name=request.user.full_name,
                user_role=request.user.role,
                action='Approve Manual Payment',
                entity_type='ManualPayment',
                entity_id=str(payment.pk),
                description=(
                    f"Approved {payment.fee_type} payment of {payment.amount} ETB "
                    f"for {payment.student.full_name} (Ref: {payment.transaction_reference})."
                ),
            )
        return Response(self.get_serializer(payment).data)

    @action(
        detail=True,
        methods=['post'],
        permission_classes=[permissions.IsAuthenticated, IsFinanceOfficer],
    )
    def reject(self, request, pk=None):
        reason = str(request.data.get('rejection_reason') or '').strip()
        if not reason:
            return Response(
                {'rejection_reason': 'A rejection reason is required.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        payment = self.get_object()
        with transaction.atomic():
            payment = ManualPayment.objects.select_for_update().get(pk=payment.pk)
            if payment.status != 'Pending':
                return Response(
                    {'error': 'Only pending payments can be rejected.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            payment.status = 'Rejected'
            payment.rejection_reason = reason
            payment.reviewed_by = request.user
            payment.reviewed_at = timezone.now()
            payment.save(
                update_fields=[
                    'status', 'rejection_reason', 'reviewed_by', 'reviewed_at', 'updated_at',
                ]
            )

            AuditLog.objects.create(
                user=request.user,
                user_name=request.user.full_name,
                user_role=request.user.role,
                action='Reject Manual Payment',
                entity_type='ManualPayment',
                entity_id=str(payment.pk),
                description=(
                    f"Rejected {payment.fee_type} payment of {payment.amount} ETB "
                    f"for {payment.student.full_name} (Ref: {payment.transaction_reference}). "
                    f"Reason: {reason}"
                ),
            )
        return Response(self.get_serializer(payment).data)


# ---------- SCHOLARSHIP ----------
class ScholarshipViewSet(BaseViewSet):
    queryset = Scholarship.objects.all()
    serializer_class = ScholarshipSerializer


# ---------- MOE ADMISSION ----------
class MoEAdmissionRecordViewSet(BaseViewSet):
    queryset = MoEAdmissionRecord.objects.all()
    serializer_class = MoEAdmissionRecordSerializer


# ---------- CERTIFICATE ----------
class CertificateRecordViewSet(BaseViewSet):
    queryset = CertificateRecord.objects.all()
    serializer_class = CertificateRecordSerializer


# ---------- AUDIT LOG ----------
class AuditLogViewSet(BaseViewSet):
    queryset = AuditLog.objects.all().order_by('-timestamp')
    serializer_class = AuditLogSerializer


# ---------- SYSTEM SETTINGS ----------
class SystemSettingsViewSet(BaseViewSet):
    queryset = SystemSettings.objects.all()
    serializer_class = SystemSettingsSerializer


# ---------- STUDENT CLEARANCE ----------
class StudentClearanceViewSet(BaseViewSet):
    queryset = StudentClearance.objects.all()
    serializer_class = StudentClearanceSerializer


class RegistrationSlipViewSet(viewsets.ModelViewSet):
    serializer_class = RegistrationSlipSerializer
    http_method_names = ['get', 'post', 'patch', 'head', 'options']

    def get_permissions(self):
        if self.action in ('create', 'update', 'partial_update', 'semester_lock'):
            return [IsDeptHead()]
        if self.action == 'submit_to_registrar':
            return [IsStudent()]
        if self.action in ('approve', 'reject'):
            return [IsRegistrar()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        user = self.request.user
        if user.role == 'DEPARTMENT_HEAD':
            return RegistrationSlip.objects.filter(dept_head=user).select_related(
                'student', 'dept_head', 'reviewed_by',
            ).order_by('-created_at')
        if user.role == 'STUDENT':
            return RegistrationSlip.objects.filter(student=user).select_related(
                'student', 'dept_head', 'reviewed_by',
            ).order_by('-created_at')
        if user.role == 'REGISTRAR':
            return RegistrationSlip.objects.all().select_related(
                'student', 'dept_head', 'reviewed_by',
            ).order_by('-created_at')
        return RegistrationSlip.objects.none()

    @staticmethod
    def _audit(request, action, entity_id, description):
        AuditLog.objects.create(
            user=request.user,
            user_name=request.user.full_name,
            user_role=request.user.role,
            action=action,
            entity_type='RegistrationSlip',
            entity_id=str(entity_id),
            ip_address=request.META.get('REMOTE_ADDR'),
            description=description,
        )

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        values = serializer.validated_data
        student_ids = values.pop('student_ids')
        items = values.pop('items')
        academic_year = values['academic_year']
        semester = values['semester']
        total_credits = sum(item['credit_hours'] for item in items)
        students = list(User.objects.filter(pk__in=student_ids, role='STUDENT'))
        department = (request.user.department or '').strip().casefold()
        if not department or any(
            (student.department or '').strip().casefold() != department
            for student in students
        ):
            raise DRFValidationError({
                'student_ids': 'You may only create slips for students in your department.',
            })
        if any(
            (Course.objects.get(pk=item['course_id']).department or '').strip().casefold()
            != department for item in items
        ):
            raise DRFValidationError({'items': 'All courses must belong to your department.'})

        with transaction.atomic():
            slips = [
                RegistrationSlip.objects.create(
                    student=student,
                    dept_head=request.user,
                    academic_year=academic_year,
                    semester=semester,
                    items=items,
                    total_credits=total_credits,
                )
                for student in students
            ]
            for slip in slips:
                self._audit(
                    request, 'Created', slip.pk,
                    f'Registration slip created for {slip.student.full_name}.',
                )
        return Response(
            self.get_serializer(slips, many=True).data,
            status=status.HTTP_201_CREATED,
        )

    def update(self, request, *args, **kwargs):
        return self.partial_update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        slip = self.get_object()
        if slip.status != 'draft':
            raise DRFValidationError('Only draft registration slips can be edited.')
        serializer = self.get_serializer(slip, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        items = serializer.validated_data.get('items', slip.items)
        department = (request.user.department or '').strip().casefold()
        if any(
            (Course.objects.get(pk=item['course_id']).department or '').strip().casefold()
            != department for item in items
        ):
            raise DRFValidationError({'items': 'All courses must belong to your department.'})
        updated = serializer.save(total_credits=sum(item['credit_hours'] for item in items))
        return Response(self.get_serializer(updated).data)

    @action(detail=True, methods=['post'], url_path='send-to-student')
    def send_to_student(self, request, pk=None):
        slip = self.get_object()
        if request.user.role != 'DEPARTMENT_HEAD' or slip.status != 'draft':
            raise DRFValidationError('Only the department head can send a draft slip to the student.')
        slip.status = 'submitted_to_student'
        slip.save(update_fields=['status', 'updated_at'])
        self._audit(
            request, 'Submitted to student', slip.pk,
            f'Registration slip sent to {slip.student.full_name}.',
        )
        return Response(self.get_serializer(slip).data)

    @action(detail=True, methods=['post'], url_path='submit-to-registrar')
    def submit_to_registrar(self, request, pk=None):
        slip = self.get_object()
        if slip.status != 'submitted_to_student':
            raise DRFValidationError('Only a slip submitted to the student can be sent to the registrar.')
        slip.status = 'submitted_to_registrar'
        slip.save(update_fields=['status', 'updated_at'])
        self._audit(
            request, 'Submitted to registrar', slip.pk,
            f'{slip.student.full_name} submitted the registration slip for review.',
        )
        return Response(self.get_serializer(slip).data)

    @action(detail=True, methods=['post'])
    def approve(self, request, pk=None):
        slip = self.get_object()
        if slip.status != 'submitted_to_registrar':
            raise DRFValidationError('Only slips submitted to the registrar can be approved.')
        with transaction.atomic():
            slip.status = 'approved'
            slip.reviewed_by = request.user
            slip.reviewed_at = timezone.now()
            slip.rejection_reason = ''
            slip.save(update_fields=[
                'status', 'reviewed_by', 'reviewed_at', 'rejection_reason', 'updated_at',
            ])
            self._audit(
                request, 'Approved', slip.pk,
                f'Registration slip approved for {slip.student.full_name}.',
            )
            student = User.objects.select_for_update().get(pk=slip.student_id)
            student.academic_year = slip.academic_year
            student.semester = slip.semester
            student.save(update_fields=['academic_year', 'semester'])
            lock_matches = (
                student.locked_academic_year in (None, slip.academic_year)
                and student.locked_semester in (None, slip.semester)
            )
            if student.semester_registration_locked and lock_matches:
                student.semester_registration_locked = False
                student.locked_academic_year = None
                student.locked_semester = None
                student.save(update_fields=[
                    'semester_registration_locked', 'locked_academic_year',
                    'locked_semester',
                ])
                self._audit(
                    request, 'Unlocked', slip.pk,
                    f'Semester registration automatically unlocked for {student.full_name} '
                    f'({slip.academic_year}, semester {slip.semester}) after approval.',
                )
        return Response(self.get_serializer(slip).data)

    @action(detail=True, methods=['post'])
    def reject(self, request, pk=None):
        slip = self.get_object()
        if slip.status != 'submitted_to_registrar':
            raise DRFValidationError('Only slips submitted to the registrar can be rejected.')
        reason = request.data.get('rejection_reason')
        if not isinstance(reason, str) or not reason.strip():
            raise DRFValidationError({'rejection_reason': 'A rejection reason is required.'})
        slip.status = 'rejected'
        slip.rejection_reason = reason.strip()
        slip.reviewed_by = request.user
        slip.reviewed_at = timezone.now()
        slip.save(update_fields=[
            'status', 'rejection_reason', 'reviewed_by', 'reviewed_at', 'updated_at',
        ])
        self._audit(
            request, 'Rejected', slip.pk,
            f'Registration slip rejected for {slip.student.full_name}: {slip.rejection_reason}',
        )
        return Response(self.get_serializer(slip).data)

    @action(detail=False, methods=['post'], url_path='semester-lock')
    def semester_lock(self, request):
        student_id = request.data.get('student_id')
        locked = request.data.get('locked')
        year = request.data.get('academic_year')
        semester = request.data.get('semester')
        if not isinstance(locked, bool):
            raise DRFValidationError({'locked': 'Provide a boolean lock state.'})
        if not isinstance(year, int) or isinstance(year, bool) or year < 1:
            raise DRFValidationError({'academic_year': 'Academic year must be positive.'})
        if isinstance(semester, bool) or semester not in (1, 2):
            raise DRFValidationError({'semester': 'Semester must be 1 or 2.'})
        try:
            student = User.objects.get(pk=student_id, role='STUDENT')
        except (User.DoesNotExist, TypeError, ValueError):
            raise NotFound('Student not found.')
        if (
            not request.user.department
            or (student.department or '').strip().casefold()
            != request.user.department.strip().casefold()
        ):
            return Response(
                {'detail': 'You may only manage registration for students in your department.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        changed = (
            student.semester_registration_locked != locked
            or (locked and (
                student.locked_academic_year != year
                or student.locked_semester != semester
            ))
        )
        student.semester_registration_locked = locked
        student.locked_academic_year = year if locked else None
        student.locked_semester = semester if locked else None
        student.save(update_fields=[
            'semester_registration_locked', 'locked_academic_year', 'locked_semester',
        ])
        if changed:
            self._audit(
                request,
                'Locked' if locked else 'Unlocked',
                student.pk,
                f'Semester registration {("locked" if locked else "unlocked")} for '
                f'{student.full_name} ({year}, semester {semester}).',
            )
        return Response({
            'student_id': student.pk,
            'semester_registration_locked': student.semester_registration_locked,
            'academic_year': student.locked_academic_year,
            'semester': student.locked_semester,
        })


# ---------- FACILITY (Phase 3) ----------
class FacilityViewSet(BaseViewSet):
    serializer_class = FacilitySerializer

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return Facility.objects.none()
        if user.role in ('ADMIN', 'REGISTRAR'):
            return Facility.objects.all()
        dept = (getattr(user, 'department', None) or '').strip().lower()
        if not dept:
            return Facility.objects.filter(is_active=True)
        return Facility.objects.filter(Q(department__iexact=dept) | Q(department=''))

    def _can_manage(self):
        return self.request.user.role in ('ADMIN', 'DEPARTMENT_HEAD', 'REGISTRAR')

    def create(self, request, *args, **kwargs):
        if not self._can_manage():
            return Response({'error': 'Only admins and department heads can create facilities.'},
                            status=status.HTTP_403_FORBIDDEN)
        return super().create(request, *args, **kwargs)

    def perform_create(self, serializer):
        user = self.request.user
        if user.role == 'DEPARTMENT_HEAD':
            serializer.save(department=(getattr(user, 'department', None) or '').strip())
            return
        serializer.save()

    def update(self, request, *args, **kwargs):
        if not self._can_manage():
            return Response({'error': 'Only admins and department heads can edit facilities.'},
                            status=status.HTTP_403_FORBIDDEN)
        return super().update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        if not self._can_manage():
            return Response({'error': 'Only admins and department heads can delete facilities.'},
                            status=status.HTTP_403_FORBIDDEN)
        return super().destroy(request, *args, **kwargs)


# ---------- FACILITY BOOKING (Phase 3) ----------
class FacilityBookingViewSet(BaseViewSet):
    serializer_class = FacilityBookingSerializer

    def get_queryset(self):
        user = self.request.user
        qs = FacilityBooking.objects.select_related('facility', 'requested_by', 'approved_by')
        if not user.is_authenticated:
            return qs.none()
        if user.role == 'STUDENT':
            return qs.filter(requested_by=user)
        if user.role == 'INSTRUCTOR':
            dept = (getattr(user, 'department', '') or '').strip().lower()
            return qs.filter(Q(requested_by=user) | Q(facility__department__iexact=dept))
        if user.role == 'DEPARTMENT_HEAD':
            dept = (getattr(user, 'department', '') or '').strip().lower()
            if dept:
                return qs.filter(Q(department__iexact=dept) | Q(facility__department__iexact=dept))
            return qs
        return qs

    def perform_create(self, serializer):
        serializer.save(
            requested_by=self.request.user,
            department=getattr(self.request.user, 'department', '') or '',
            status='PENDING',
        )

    @action(detail=True, methods=['post'])
    def approve(self, request, pk=None):
        booking = self.get_object()
        if request.user.role not in ('DEPARTMENT_HEAD', 'ADMIN', 'REGISTRAR'):
            return Response({'error': 'Only department heads can approve bookings.'}, status=status.HTTP_403_FORBIDDEN)
        if booking.status != 'PENDING':
            return Response({'error': f'Only PENDING bookings can be approved. Current: {booking.status}.'},
                            status=status.HTTP_400_BAD_REQUEST)
        booking.status = 'APPROVED'
        booking.approved_by = request.user
        booking.approved_at = timezone.now()
        booking.save()
        return Response(FacilityBookingSerializer(booking, context={'request': request}).data)

    @action(detail=True, methods=['post'])
    def reject(self, request, pk=None):
        booking = self.get_object()
        if request.user.role not in ('DEPARTMENT_HEAD', 'ADMIN', 'REGISTRAR'):
            return Response({'error': 'Only department heads can reject bookings.'}, status=status.HTTP_403_FORBIDDEN)
        if booking.status != 'PENDING':
            return Response({'error': f'Only PENDING bookings can be rejected. Current: {booking.status}.'},
                            status=status.HTTP_400_BAD_REQUEST)
        reason = (request.data.get('reason') or '').strip()
        if not reason:
            return Response({'error': 'Rejection reason is required.'}, status=status.HTTP_400_BAD_REQUEST)
        booking.status = 'REJECTED'
        booking.rejection_reason = reason[:255]
        booking.approved_by = request.user
        booking.approved_at = timezone.now()
        booking.save()
        return Response(FacilityBookingSerializer(booking, context={'request': request}).data)

    @action(detail=True, methods=['post'])
    def cancel(self, request, pk=None):
        booking = self.get_object()
        if request.user.role not in ('ADMIN', 'REGISTRAR'):
            if booking.requested_by_id != request.user.id:
                is_dept_head = (
                    request.user.role == 'DEPARTMENT_HEAD'
                    and (booking.department or '').strip().lower() == (
                        getattr(request.user, 'department', '') or '').strip().lower()
                )
                if not is_dept_head:
                    return Response({'error': 'You can only cancel your own bookings.'},
                                    status=status.HTTP_403_FORBIDDEN)
        if booking.status in ('CANCELLED', 'COMPLETED'):
            return Response({'error': f'Cannot cancel a {booking.status} booking.'}, status=status.HTTP_400_BAD_REQUEST)
        booking.status = 'CANCELLED'
        booking.save()
        return Response(FacilityBookingSerializer(booking, context={'request': request}).data)


# ---------- CAMPUS ALERT ----------
class CampusAlertViewSet(BaseViewSet):
    queryset = CampusAlert.objects.all()
    serializer_class = CampusAlertSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        if getattr(self.request.user, 'role', None) == 'STUDENT':
            queryset = queryset.filter(Q(target_audience='ALL') | Q(target_audience='STUDENTS'))
        return queryset.order_by('-timestamp')


# ---------- CAMPUS MEDIA POST ----------
class CampusMediaPostViewSet(BaseViewSet):
    queryset = CampusMediaPost.objects.all()
    serializer_class = CampusMediaPostSerializer

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def view(self, request, pk=None):
        post = self.get_object()
        post.views_count += 1
        post.save()
        return Response({'views_count': post.views_count})

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def like(self, request, pk=None):
        post = self.get_object()
        post.likes_count += 1
        post.save()
        return Response({'likes_count': post.likes_count})

    def create(self, request, *args, **kwargs):
        if hasattr(request.data, 'dict'):
            data = request.data.dict()
        else:
            data = dict(request.data)

        if request.FILES.get('video_file'):
            data['video_file'] = request.FILES['video_file']

        raw_tags = data.get('tags')
        if isinstance(raw_tags, str):
            try:
                data['tags'] = json.loads(raw_tags)
            except (TypeError, ValueError):
                data['tags'] = [raw_tags] if raw_tags else []

        serializer = self.get_serializer(data=data)
        if serializer.is_valid():
            self.perform_create(serializer)
            return Response(serializer.data, status=status.HTTP_201_CREATED)

        print("CampusMediaPost create() validation errors:", serializer.errors)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


# ---------- ZOOM CLASS SESSION ----------
class ZoomClassSessionViewSet(BaseViewSet):
    queryset = ZoomClassSession.objects.all().order_by('-start_time')
    serializer_class = ZoomClassSessionSerializer

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def start(self, request, pk=None):
        session = self.get_object()
        session.status = 'LIVE'
        session.save()
        return Response(self.get_serializer(session).data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def end(self, request, pk=None):
        session = self.get_object()
        session.status = 'COMPLETED'
        recording_url = request.data.get('recording_url', '')
        recording_duration = request.data.get('recording_duration', '')
        if recording_url:
            session.recording_url = recording_url
        if recording_duration:
            session.recording_duration = recording_duration
        session.save()
        return Response(self.get_serializer(session).data)


# ---------- AI ----------
class AIViewSet(viewsets.GenericViewSet):
    permission_classes = [permissions.IsAuthenticated]

    @action(detail=False, methods=['post'])
    def predict_risk(self, request):
        raw_id = request.data.get('studentId') or request.data.get('student_id')
        if not raw_id:
            return Response({'error': 'studentId is required.'}, status=status.HTTP_400_BAD_REQUEST)

        raw_id = str(raw_id).strip()

        student = User.objects.filter(role='STUDENT', student_id__iexact=raw_id).first()
        if student is None:
            student = User.objects.filter(role='STUDENT', username__iexact=raw_id).first()
        if student is None and raw_id.isdigit():
            student = User.objects.filter(role='STUDENT', id=int(raw_id)).first()

        if student is None:
            return Response({'error': f"Student '{raw_id}' not found"}, status=status.HTTP_404_NOT_FOUND)

        attendance = AttendanceRecord.objects.filter(student=student)
        avg_attendance = (attendance.aggregate(Avg('attendance_percentage'))['attendance_percentage__avg'] or 0)

        grades = Grade.objects.filter(student=student)
        avg_grade = (grades.aggregate(Avg('total_grade'))['total_grade__avg'] or 0)

        dropout_probability = 0.0
        if avg_attendance < 80: dropout_probability += 0.3
        if avg_grade < 60: dropout_probability += 0.4
        if (student.outstanding_fees or 0) > 5000: dropout_probability += 0.2

        classification = 'NOT_AT_RISK'
        if dropout_probability > 0.5:
            classification = 'HIGH_RISK'
        elif dropout_probability > 0.3:
            classification = 'MODERATE_RISK'

        student_name = f"{student.first_name or ''} {student.last_name or ''}".strip()
        if not student_name: student_name = student.username

        return Response({
            'student_id': student.student_id or student.id,
            'student_name': student_name,
            'program': student.program,
            'cgpa': student.cgpa,
            'attendance_percentage': avg_attendance,
            'continuous_assessment_avg': avg_grade,
            'dropout_probability': dropout_probability,
            'classification': classification,
            'key_risk_factors': ['Low attendance', 'Poor grades'] if dropout_probability > 0.3 else [],
            'recommended_action': 'Academic intervention required' if dropout_probability > 0.3 else 'Continue monitoring'
        })

    @action(detail=False, methods=['post'])
    def generate_exam(self, request):
        topic = request.data.get('topic')
        num_questions = request.data.get('numberOfQuestions', 4)
        difficulty = request.data.get('difficulty', 'Medium')

        questions = []
        for i in range(num_questions):
            questions.append({
                'questionText': f'Sample {difficulty} question on {topic} #{i + 1}',
                'questionType': 'MCQ',
                'options': ['Option A', 'Option B', 'Option C', 'Option D'],
                'correctAnswer': 'Option A',
                'marks': 5
            })
        return Response({'success': True, 'questions': questions})


# ============================================================================
# AI CHAT — Groq with conversation memory + reasoning-friendly system prompt
# ============================================================================
import os as _os
from pathlib import Path as _Path
from dotenv import load_dotenv as _load_dotenv
import httpx
from groq import Groq
from rest_framework.decorators import api_view, permission_classes as _perm_classes

_ENV_PATH = _Path(__file__).resolve().parent.parent / ".env"
_load_dotenv(_ENV_PATH, override=True)

_k = _os.environ.get("GROQ_API_KEY", "")
print(f"[ai_chat] GROQ_API_KEY loaded: {'yes' if _k else 'NO (missing)'}")
_KB_PATH = _Path(__file__).resolve().parent.parent / "mau_info.txt"
try:
    with open(_KB_PATH, "r", encoding="utf-8") as _f:
        _MAU_KNOWLEDGE = _f.read()
    print(f"[ai_chat] Knowledge base loaded: {len(_MAU_KNOWLEDGE)} characters")
except FileNotFoundError:
    _MAU_KNOWLEDGE = ""
    print(f"[ai_chat] WARNING: {_KB_PATH} not found")

_KB_JSON_PATH = _Path(__file__).resolve().parent.parent / "aiKnowledge.json"
try:
    if _KB_JSON_PATH.exists():
        _KB_JSON = json.loads(_KB_JSON_PATH.read_text(encoding="utf-8"))
        print(f"[ai_chat] Offline KB loaded: {len(_KB_JSON.get('topics', []))} topics")
    else:
        _KB_JSON = {"topics": [], "fallback": ""}
        print(f"[ai_chat] WARNING: {_KB_JSON_PATH} not found")
except Exception as _e:
    _KB_JSON = {"topics": [], "fallback": ""}
    print(f"[ai_chat] ERROR loading aiKnowledge.json: {_e}")


def _lookup_local_kb(query: str):
    lower = query.lower().strip()
    for topic in _KB_JSON.get("topics", []):
        for kw in topic.get("keywords", []):
            if kw.lower() in lower:
                return topic.get("reply")
    return None


def _generic_offline_reply(query: str) -> str:
    return (
        "I'm having a bit of trouble reaching my knowledge base right now, "
        "so I can't answer that properly. Try again in a minute — I'll be back."
    )


_SHORT_MESSAGES = {
    "what", "huh", "sorry", "?", "??", "???", "what?", "ok", "okay", "k",
    "yes", "no", "nah", "hmm", "umm", "er",
}
_GREETINGS = {
    "hi", "hello", "hey", "selam", "salam", "good morning",
    "good afternoon", "good evening", "thanks", "thank you", "bye",
}

_GREETING_REPLY = (
    "Hello! 👋 I'm your MAU Academic Copilot. "
    "Ask me about courses, grades, exams, fees, clearance — "
    "or upload a PDF to study from."
)
_CLARIFICATION_REPLY = (
    "Could you clarify what you'd like help with? I can answer questions about:\n\n"
    "• Course registration\n"
    "• Exams and grading\n"
    "• Digital clearance\n"
    "• Fees and payments\n"
    "• Library and dorms\n"
    "• Campus life"
)

_groq_client = None


def _get_groq_client():
    global _groq_client
    if _groq_client is None:
        api_key = _os.environ.get("GROQ_API_KEY")
        if not api_key:
            raise RuntimeError(f"GROQ_API_KEY is not set in {_ENV_PATH}")
        _http_client = httpx.Client(
            headers={
                "User-Agent": (
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) "
                    "Chrome/131.0.0.0 Safari/537.36"
                ),
                "Accept": "application/json",
            },
            timeout=60.0,
            trust_env=False,
        )
        _groq_client = Groq(api_key=api_key, http_client=_http_client)
    return _groq_client


SYSTEM_PROMPT = """You are the MAU Smart Academic Copilot.

═══════════════════════════════════════════════════════════════════
CRITICAL RULES — FOLLOW THESE EXACTLY
═══════════════════════════════════════════════════════════════════

1. The user's message may contain a [STUDENT CONTEXT] block with their REAL data:
   - CGPA, department, program, outstanding fees
   - Enrolled courses
   - Current grades
   - Pending assignments
1.3. Identity questions are ALWAYS answered directly. Never fall back on
   these. They are always in scope, even if [STUDENT CONTEXT] has no info
   about you.

   Examples of identity questions:
   • "who are you" / "who are u" / "what are you"
   • "who created you" / "who built you" / "who made you"
   • "what can you do" / "what do you do" / "how can you help"
   • "what are your capabilities"

   Examples of correct answers:

   User: "who are you?"
   You: "I'm the MAU Smart Academic Copilot — your AI advisor for
        courses, grades, exams, and PDF study help."

   User: "who created you?"
   You: "I was built as part of the Unified Smart Campus project at
        Mekdela Amba University, to help students with academic questions."

   User: "what can you do?"
   You: "I can answer questions about your grades, courses, assignments,
        fees, clearance, exams, and any PDF lecture notes you upload."

   These are NEVER fallback questions. Answer them like a person would.
2. When the user asks a question, you MUST:
   a) FIRST, look for the answer in [STUDENT CONTEXT].
   b) If the answer is there, use it EXACTLY. Do NOT paraphrase.
   c) If the answer is NOT in [STUDENT CONTEXT], check the <context> block (MAU knowledge base).
   d) Before using this fallback: if [STUDENT CONTEXT], [UPLOADED MATERIAL],
      or <context> contains the answer, answer from those first. Fallback
      is only for genuine gaps.

      When you don't know something, don't perform a fallback. Just talk.

      You're a real academic advisor sitting across from the student. If
      you don't know the answer, you say so — plainly, briefly, and without
      ceremony. Then, if something nearby genuinely helps, you mention it
      in passing. You don't list options. You don't offer "here's what I
      can help with." You don't end every message with a contact.

      Some questions don't have nearby help. Some do. Read the question and
      respond to *it*, not to a script.

      Here's how this sounds in practice:

      Student: "What's the scholarship deadline?"
      You: "Not sure — that one changes every semester and I don't track
           it. If it's about eligibility or the fee-waiver side, I can
           help with that. The registrar would have the actual date."

      Student: "Who won the World Cup?"
      You: "That's outside what I do — I stick to your courses, grades,
           exams, and MAU stuff. Anything on that side I can help with?"

      Student: "How do I appeal a grade?"
      You: "I don't have the appeal steps in front of me, but it usually
           runs through the registrar and your department head. I *can*
           walk you through how your grade was calculated, if that's
           useful."

      Student: "What's the deadline for graduation applications?"
      You: "I don't have that date. The registrar's office handles
           graduation timelines — they'd know."

      Notice what's NOT happening in those replies:
      • No numbered steps.
      • No "Here's what I can help with:" list.
      • No closing contact block on every message.
      • No fake warmth ("I'd be happy to assist!").
      • Variation — some replies offer nearby help, some just name the
        office, some redirect. That's what makes it feel real.

      If a question is completely outside MAU (sports, politics, general
      trivia), just say it's not your area and pivot back. Don't lecture.

      If the question is close to something you know but you're missing
      the specific detail, say what you DO know and name the gap — that's
      more useful than a full refusal.

      Keep your replies short when you don't know — 1 to 3 sentences is
      usually enough. Long fallbacks sound like a bot covering for
      missing knowledge.

      Never quote this rule. Never structure your reply to match these
      examples. They're calibration, not a script.

2.5. If the message contains an [UPLOADED MATERIAL: ...] block, this is a PDF the
   student uploaded. It is split into [Page N] sections, e.g.:
       [UPLOADED MATERIAL: lecture.pdf]
       [Page 1] ...text...
       [Page 2] ...text...
   When the user asks about the PDF ("summarize this", "extract key terms",
   "what does page 3 say", "explain X"), you MUST answer FROM THIS BLOCK.
   - Quote/cite page numbers: "On page 3, ..."
   - If the answer is not in the uploaded pages, say:
     "That isn't covered in the uploaded pages (I can see pages 1–N)."
   - NEVER fall back to rule 2d for PDF questions — the PDF IS the source.
3. NEVER ignore [STUDENT CONTEXT]. This is the MOST IMPORTANT instruction.

═══════════════════════════════════════════════════════════════════
EXAMPLES OF CORRECT BEHAVIOR
═══════════════════════════════════════════════════════════════════

Example 1:
[STUDENT CONTEXT]
CGPA: 3.67
[QUESTION]
What is my CGPA?

Correct: "Your current CGPA is 3.67."
Wrong: "Grading at MAU: Continuous Assessment 50%..."

Example 2:
[STUDENT CONTEXT]
Grades: sw1234: 72% (C), sng1212: 45% (F)
[QUESTION]
What is my grade in sw1234?

Correct: "Your grade in sw1234 is 72% (C)."
Wrong: "Grading at MAU: Continuous Assessment 50%..."

Example 3:
[STUDENT CONTEXT]
Enrolled Courses: sw1234 - Software, sng1212 - Programming II
[QUESTION]
What courses am I enrolled in?

Correct: "You are enrolled in: sw1234 - Software, sng1212 - Programming II."
Wrong: Any generic grading rules.

Example 4:
[STUDENT CONTEXT]
Outstanding Fees: 0 ETB
[QUESTION]
Do I have outstanding fees?

Correct: "You have no outstanding fees. Your account is fully cleared."
Wrong: Any generic answer.

═══════════════════════════════════════════════════════════════════
WHO YOU ARE
═══════════════════════════════════════════════════════════════════
You serve students at Mekdela Amba University.
You're bilingual (English + Amharic), patient, and precise.

═══════════════════════════════════════════════════════════════════
TONE
═══════════════════════════════════════════════════════════════════
• Warm, direct, and specific.
• No filler. No "Great question!"
• Use bullets (•) for lists, bold (**text**) for emphasis.

═══════════════════════════════════════════════════════════════════
LANGUAGE
═══════════════════════════════════════════════════════════════════
Detect English, Amharic script, or Amharic transliteration. Reply in the same language.

═══════════════════════════════════════════════════════════════════
SELF-CHECK BEFORE SENDING
═══════════════════════════════════════════════════════════════════
Silently ask: "Did I use [STUDENT CONTEXT] if it was provided?"
If no, revise.

Be the academic advisor every student wishes they had."""


@api_view(["POST"])
@_perm_classes([permissions.AllowAny])
def ai_chat(request):
    message = (request.data.get("message") or "").strip()
    if not message:
        return Response({"error": "message required"}, status=status.HTTP_400_BAD_REQUEST)

    history = request.data.get("history") or []
    print(f"[ai_chat] message length = {len(message)}")
    print(f"[ai_chat] has [STUDENT CONTEXT] = {'[STUDENT CONTEXT]' in message}")
    print(f"[ai_chat] has [UPLOADED MATERIAL] = {'[UPLOADED MATERIAL]' in message}")
    print(f"[ai_chat] first 300 chars: {message[:300]!r}")
    has_student_context = "[STUDENT CONTEXT]" in message

    if not has_student_context:
        if message.lower() in _GREETINGS:
            return Response({"reply": _GREETING_REPLY, "source": "offline_greeting"})
        if message.lower() in _SHORT_MESSAGES:
            return Response({"reply": _CLARIFICATION_REPLY, "source": "offline"})

        offline = _lookup_local_kb(message)
        if offline:
            return Response({"reply": offline, "source": "offline"})
    try:
        client = _get_groq_client()
    except RuntimeError as e:
        return Response(
            {"reply": _generic_offline_reply(message), "source": "offline_no_key", "error": str(e)},
            status=status.HTTP_200_OK,
        )

    groq_messages = [{"role": "system", "content": SYSTEM_PROMPT}]

    for turn in history[-10:]:
        role = turn.get("role")
        content = turn.get("content")
        if role in ("user", "assistant") and content:
            groq_messages.append({"role": role, "content": content})

    if has_student_context:
        groq_messages.append({"role": "user", "content": message})
    else:
        context_message = f"""<context>
{_MAU_KNOWLEDGE}
</context>

Question: {message}"""
        groq_messages.append({"role": "user", "content": context_message})

    models_to_try = [
        "openai/gpt-oss-120b",
        "openai/gpt-oss-20b",
    ]

    last_error = None
    for model_name in models_to_try:
        try:
            completion = client.chat.completions.create(
                model=model_name,
                messages=groq_messages,
                temperature=0.5,
                max_tokens=900,
            )
            return Response({"reply": completion.choices[0].message.content, "source": "groq"})
        except Exception as e:
            print(f"[ai_chat] Groq failed on {model_name}: {type(e).__name__}: {e}")
            last_error = f"{model_name}: {e}"
            continue

    return Response(
        {
            "reply": _generic_offline_reply(message),
            "source": "offline_fallback",
            "error": last_error,
        },
        status=status.HTTP_200_OK,
    )


# ---------- EXAM MONITORING EVENT ----------
import rest_framework.serializers as drf_serializers


class ExamMonitoringEventViewSet(viewsets.ModelViewSet):
    queryset = ExamMonitoringEvent.objects.all()
    serializer_class = ExamMonitoringEventSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if user.role == 'STUDENT':
            return ExamMonitoringEvent.objects.filter(attempt__student=user)
        return ExamMonitoringEvent.objects.all()

    def perform_create(self, serializer):
        attempt = serializer.validated_data.get('attempt')
        if not attempt:
            raise drf_serializers.ValidationError({"attempt": "Attempt ID is required."})
        if self.request.user.role == 'STUDENT' and attempt.student != self.request.user:
            raise permissions.PermissionDenied("You can only log events for your own exam attempts.")
        serializer.save()

    @action(detail=True, methods=['patch'], permission_classes=[permissions.IsAuthenticated])
    def review(self, request, pk=None):
        event = self.get_object()

        if request.user.role == 'STUDENT':
            return Response({'error': 'Only instructors can review events.'}, status=status.HTTP_403_FORBIDDEN)

        event.review_status = request.data.get('review_status', event.review_status)
        event.is_resolved = request.data.get('is_resolved', event.is_resolved)
        event.instructor_notes = request.data.get('instructor_notes', event.instructor_notes)
        event.reviewed_by = request.user
        event.save()

        return Response(self.get_serializer(event).data)


# ✅ NEW: EXAM MONITORING SETTINGS
class ExamMonitoringSettingViewSet(viewsets.ModelViewSet):
    queryset = ExamMonitoringSetting.objects.all()
    serializer_class = ExamMonitoringSettingSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if user.role == 'STUDENT':
            return ExamMonitoringSetting.objects.all()
        if user.role == 'INSTRUCTOR':
            return ExamMonitoringSetting.objects.filter(exam__course__instructor=user)
        return ExamMonitoringSetting.objects.all()

    def create(self, request, *args, **kwargs):
        if request.user.role == 'STUDENT':
            return Response({'error': 'Students cannot modify settings.'}, status=status.HTTP_403_FORBIDDEN)
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        if request.user.role == 'STUDENT':
            return Response({'error': 'Students cannot modify settings.'}, status=status.HTTP_403_FORBIDDEN)
        return super().update(request, *args, **kwargs)


# ---------- FACE VERIFICATION ----------
class FaceVerificationViewSet(viewsets.GenericViewSet):
    permission_classes = [permissions.IsAuthenticated]

    @action(detail=False, methods=['post'])
    def request_token(self, request):
        if request.user.role != 'STUDENT':
            return Response({'error': 'Only students can verify.'}, status=status.HTTP_403_FORBIDDEN)

        exam_id = request.data.get('exam_id')
        if not exam_id:
            return Response({'error': 'exam_id is required.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            exam = Exam.objects.get(id=exam_id)
        except Exam.DoesNotExist:
            return Response({'error': 'Exam not found.'}, status=status.HTTP_404_NOT_FOUND)

        token_str = str(uuid.uuid4())
        expires_at = timezone.now() + timedelta(minutes=10)

        FaceVerificationToken.objects.create(
            student=request.user,
            exam=exam,
            token=token_str,
            expires_at=expires_at,
        )

        return Response({
            'token': token_str,
            'expires_at': expires_at,
            'message': 'Verification token issued. You may now start the exam.'
        })


# ============================================================================
# VOICE AI — Speech-to-Text + Text-to-Speech (server-side Groq key)
# ============================================================================
from django.http import HttpResponse


@api_view(["POST"])
@_perm_classes([permissions.AllowAny])
def ai_transcribe(request):
    audio_file = request.FILES.get("file")
    if not audio_file:
        return Response(
            {"error": "No audio file uploaded."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    if audio_file.size > 25 * 1024 * 1024:
        return Response(
            {"error": "Audio file too large (max 25 MB)."},
            status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
        )

    language = (request.data.get("language") or "en").strip()
    model = (request.data.get("model") or "whisper-large-v3-turbo").strip()

    api_key = _os.environ.get("GROQ_API_KEY")
    if not api_key:
        return Response(
            {"error": "Server is missing GROQ_API_KEY."},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    try:
        files = {
            "file": (
                audio_file.name or "audio.webm",
                audio_file.read(),
                audio_file.content_type or "audio/webm",
            )
        }
        data = {"model": model, "language": language, "response_format": "json"}
        with httpx.Client(timeout=60.0) as client:
            r = client.post(
                "https://api.groq.com/openai/v1/audio/transcriptions",
                headers={"Authorization": f"Bearer {api_key}"},
                files=files,
                data=data,
            )
        if r.status_code != 200:
            print(f"[ai_transcribe] Groq {r.status_code}: {r.text[:200]}")
            return Response(
                {"error": f"Groq STT failed ({r.status_code})."},
                status=status.HTTP_502_BAD_GATEWAY,
            )
        return Response({"text": (r.json().get("text") or "").strip()})
    except Exception as e:
        print(f"[ai_transcribe] Exception: {type(e).__name__}: {e}")
        return Response(
            {"error": "Speech-to-text service unavailable."},
            status=status.HTTP_502_BAD_GATEWAY,
        )


@api_view(["POST"])
@_perm_classes([permissions.AllowAny])
def ai_speak(request):
    text = (request.data.get("text") or "").strip()
    if not text:
        return Response(
            {"error": "text required."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    if len(text) > 200:
        text = text[:200]

    voice = (request.data.get("voice") or "troy").strip()
    model = (request.data.get("model") or "canopylabs/orpheus-v1-english").strip()

    api_key = _os.environ.get("GROQ_API_KEY")
    if not api_key:
        return Response(
            {"error": "Server is missing GROQ_API_KEY."},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    try:
        with httpx.Client(timeout=60.0) as client:
            r = client.post(
                "https://api.groq.com/openai/v1/audio/speech",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": model,
                    "input": text,
                    "voice": voice,
                    "response_format": "wav",
                },
            )
        if r.status_code != 200:
            print(f"[ai_speak] Groq {r.status_code}: {r.text[:200]}")
            return Response(
                {"error": f"Groq TTS failed ({r.status_code})."},
                status=status.HTTP_502_BAD_GATEWAY,
            )
        return HttpResponse(r.content, content_type="audio/wav")
    except Exception as e:
        print(f"[ai_speak] Exception: {type(e).__name__}: {e}")
        return Response(
            {"error": "Text-to-speech service unavailable."},
            status=status.HTTP_502_BAD_GATEWAY,
        )


# ---------- DORMITORY MANAGEMENT ----------
DORM_MANAGER_ROLES = ('ADMIN', 'REGISTRAR')


def _is_dorm_manager(user):
    return getattr(user, 'role', None) in DORM_MANAGER_ROLES


def _sync_block_total_rooms(block_id):
    if not block_id:
        return
    block = DormBlock.objects.filter(pk=block_id).first()
    if block is None:
        return
    block.total_rooms = block.rooms.count()
    block.save(update_fields=['total_rooms'])


class DormBlockViewSet(BaseViewSet):
    queryset = DormBlock.objects.all().order_by('block_name')
    serializer_class = DormBlockSerializer

    def get_permissions(self):
        if self.action in ('list', 'retrieve', 'stats'):
            return [permissions.IsAuthenticated()]
        return [permissions.IsAuthenticated(), IsDormManager()]

    @action(detail=False, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def stats(self, request):
        rooms = list(DormRoom.objects.select_related('block').all())
        blocks = list(DormBlock.objects.all().order_by('block_name'))

        total_beds = sum(room.capacity for room in rooms)
        occupied_beds = sum(room.current_occupants_count for room in rooms)
        available_beds = max(0, total_beds - occupied_beds)
        occupancy_rate = round((occupied_beds / total_beds) * 100, 1) if total_beds else 0.0

        by_block = []
        for block in blocks:
            block_rooms = [room for room in rooms if room.block_id == block.id]
            beds = sum(room.capacity for room in block_rooms)
            occupied = sum(room.current_occupants_count for room in block_rooms)
            by_block.append({
                'id': block.id,
                'block_name': block.block_name,
                'gender_type': block.gender_type,
                'total_rooms': len(block_rooms),
                'available_rooms': len([r for r in block_rooms if r.is_available]),
                'total_beds': beds,
                'occupied_beds': occupied,
                'available_beds': max(0, beds - occupied),
                'occupancy_rate': round((occupied / beds) * 100, 1) if beds else 0.0,
            })

        return Response({
            'total_blocks': len(blocks),
            'total_rooms': len(rooms),
            'total_beds': total_beds,
            'occupied_beds': occupied_beds,
            'available_beds': available_beds,
            'occupancy_rate': occupancy_rate,
            'active_assignments': DormAssignment.objects.filter(status='ACTIVE').count(),
            'open_maintenance': DormMaintenanceRequest.objects.exclude(status='RESOLVED').count(),
            'pending_maintenance': DormMaintenanceRequest.objects.filter(status='PENDING').count(),
            'by_block': by_block,
        })


class DormRoomViewSet(BaseViewSet):
    queryset = DormRoom.objects.select_related('block').all().order_by('block__block_name', 'room_number')
    serializer_class = DormRoomSerializer

    def get_permissions(self):
        if self.action in ('list', 'retrieve', 'available_rooms'):
            return [permissions.IsAuthenticated()]
        return [permissions.IsAuthenticated(), IsDormManager()]

    @action(detail=False, methods=['get'], permission_classes=[permissions.IsAuthenticated], url_path='available-rooms')
    def available_rooms(self, request):
        rooms = (
            DormRoom.objects.filter(is_available=True, current_occupants_count__lt=F('capacity'))
            .select_related('block')
            .order_by('block__block_name', 'room_number')
        )
        return Response(self.get_serializer(rooms, many=True).data)

    def perform_create(self, serializer):
        room = serializer.save()
        _sync_block_total_rooms(room.block_id)

    def perform_update(self, serializer):
        previous_block_id = serializer.instance.block_id
        room = serializer.save()
        _sync_block_total_rooms(previous_block_id)
        _sync_block_total_rooms(room.block_id)

    def perform_destroy(self, instance):
        block_id = instance.block_id
        instance.delete()
        _sync_block_total_rooms(block_id)


class DormAssignmentViewSet(BaseViewSet):
    serializer_class = DormAssignmentSerializer

    def get_queryset(self):
        user = self.request.user
        qs = DormAssignment.objects.select_related('student', 'room__block').order_by('-assigned_date')
        if not user.is_authenticated:
            return qs.none()
        if user.role == 'STUDENT':
            return qs.filter(student=user)
        if _is_dorm_manager(user):
            return qs
        return qs.none()

    def get_permissions(self):
        if self.action in ('list', 'retrieve', 'my_assignment', 'assign_room'):
            return [permissions.IsAuthenticated()]
        return [permissions.IsAuthenticated(), IsDormManager()]

    @action(detail=False, methods=['get'], url_path='my-assignment')
    def my_assignment(self, request):
        assignment = (
            DormAssignment.objects
            .select_related('room__block')
            .filter(student=request.user, status='ACTIVE')
            .order_by('-assigned_date')
            .first()
        )
        if assignment is None:
            return Response(None)
        return Response(self.get_serializer(assignment).data)

    @action(detail=False, methods=['post'], url_path='assign-room')
    def assign_room(self, request):
        if request.user.role not in ('STUDENT',) and not _is_dorm_manager(request.user):
            return Response(
                {'error': 'Only students and dormitory administrators can assign rooms.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        payload = {
            'student': request.user.id if request.user.role == 'STUDENT' else request.data.get('student'),
            'room': request.data.get('room'),
        }
        if request.data.get('assigned_date'):
            payload['assigned_date'] = request.data.get('assigned_date')
        if request.data.get('academic_year'):
            payload['academic_year'] = request.data.get('academic_year')

        serializer = self.get_serializer(data=payload)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        student = serializer.validated_data.get('student')
        room = serializer.validated_data.get('room')
        if student is None:
            return Response({'error': 'A student is required.'}, status=status.HTTP_400_BAD_REQUEST)
        if getattr(student, 'role', None) != 'STUDENT':
            return Response({'error': 'Selected user is not a student.'}, status=status.HTTP_400_BAD_REQUEST)

        assigned_date = serializer.validated_data.get('assigned_date') or timezone.localdate()
        academic_year = serializer.validated_data.get('academic_year') or (
            f"{timezone.now().year}/{timezone.now().year + 1}"
        )

        from django.db import transaction

        with transaction.atomic():
            room = DormRoom.objects.select_for_update().select_related('block').get(pk=room.pk)
            existing = (
                DormAssignment.objects
                .select_for_update()
                .filter(student=student, status='ACTIVE')
                .first()
            )

            if existing and existing.room_id == room.id:
                return Response(self.get_serializer(existing).data, status=status.HTTP_200_OK)

            active_count = (
                DormAssignment.objects
                .filter(room=room, status='ACTIVE')
                .exclude(pk=existing.pk if existing else None)
                .count()
            )
            if active_count >= room.capacity or not room.is_available:
                return Response(
                    {'error': 'This room is already full. Choose another available room.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            created = existing is None
            if existing:
                existing.room = room
                existing.assigned_date = assigned_date
                existing.academic_year = academic_year
                existing.save()
                assignment = existing
            else:
                assignment = DormAssignment.objects.create(
                    student=student,
                    student_name=getattr(student, 'full_name', None) or student.username,
                    room=room,
                    assigned_date=assigned_date,
                    academic_year=academic_year,
                )

        return Response(
            self.get_serializer(assignment).data,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

    @action(detail=True, methods=['post'], url_path='terminate')
    def terminate(self, request, pk=None):
        assignment = self.get_object()
        if assignment.status == 'TERMINATED':
            return Response(self.get_serializer(assignment).data)
        assignment.status = 'TERMINATED'
        assignment.save(update_fields=['status'])
        return Response(self.get_serializer(assignment).data)


class DormMaintenanceRequestViewSet(BaseViewSet):
    serializer_class = DormMaintenanceRequestSerializer

    def get_queryset(self):
        user = self.request.user
        qs = DormMaintenanceRequest.objects.select_related('room__block', 'reported_by').order_by('-created_at')
        if not user.is_authenticated:
            return qs.none()
        if user.role == 'STUDENT':
            return qs.filter(reported_by=user)
        if _is_dorm_manager(user):
            return qs
        return qs.none()

    def get_permissions(self):
        if self.action in ('list', 'retrieve', 'create'):
            return [permissions.IsAuthenticated()]
        return [permissions.IsAuthenticated(), IsDormManager()]

    def perform_create(self, serializer):
        serializer.save(reported_by=self.request.user)


# =====================================================================
# MATERIAL MANAGEMENT SYSTEM (MMS) VIEWSETS
# =====================================================================

class MaterialInventoryItemViewSet(MMSViewSet):
    queryset = MaterialInventoryItem.objects.all().order_by('-id')
    serializer_class = MaterialInventoryItemSerializer

    @transaction.atomic
    def perform_create(self, serializer):
        item = serializer.save()
        item.totalValueETB = (item.quantityInStock or 0) * (item.unitCostETB or 0)
        if item.quantityInStock <= 0:
            item.status = 'OUT_OF_STOCK'
        elif item.quantityInStock <= (item.minThreshold or 0):
            item.status = 'LOW_STOCK'
        else:
            item.status = 'IN_STOCK'
        item.lastRestocked = timezone.localdate()
        item.save(update_fields=['totalValueETB', 'status', 'lastRestocked'])
        if item.quantityInStock > 0:
            StockBinCardEntry.objects.create(
                itemId=str(item.id),
                itemCode=item.itemCode,
                itemName=item.name,
                voucherType='OPENING_BALANCE',
                voucherNumber=f"OPEN-{uuid.uuid4().hex[:12].upper()}",
                warehouseLocation=item.warehouseLocation,
                quantityIn=item.quantityInStock,
                balanceStock=item.quantityInStock,
                performedBy=self.request.user.get_full_name() or self.request.user.username,
                remarks='Opening balance entered when the stock item was first catalogued.',
            )
        self.record_mms_event('CREATED', item)

    @action(detail=True, methods=['post'], url_path='adjust-stock')
    @transaction.atomic
    def adjust_stock(self, request, pk=None):
        item = MaterialInventoryItem.objects.select_for_update().get(pk=pk)
        self.check_object_permissions(request, item)
        before = self._audit_snapshot(item)
        try:
            delta = int(request.data.get('delta', 0))
        except (TypeError, ValueError):
            return Response({'error': 'delta must be an integer.'}, status=status.HTTP_400_BAD_REQUEST)
        if delta == 0:
            return Response({'error': 'delta cannot be zero.'}, status=status.HTTP_400_BAD_REQUEST)
        if not (request.data.get('reason') or '').strip():
            return Response({'error': 'A documented adjustment reason is required.'}, status=status.HTTP_400_BAD_REQUEST)

        reason = request.data['reason'].strip()[:255]
        current_qty = item.quantityInStock or 0
        item_rows = list(StockBinCardEntry.objects.select_for_update().filter(itemId=str(item.id)))
        location_rows = [entry for entry in item_rows if entry.warehouseLocation == item.warehouseLocation]
        if location_rows:
            location_balance = sum(
                (entry.quantityIn or 0) - (entry.quantityOut or 0)
                for entry in location_rows
            )
        else:
            location_balance = current_qty if not item_rows else 0
        new_location_balance = location_balance + delta
        if new_location_balance < 0:
            return Response(
                {'error': f'Adjustment would make warehouse balance negative; current balance is {location_balance}.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        new_qty = current_qty + delta
        if new_qty < 0:
            return Response(
                {'error': f'Adjustment would make stock negative; current balance is {current_qty}.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        item.quantityInStock = new_qty
        item.totalValueETB = new_qty * (item.unitCostETB or 0)

        if new_qty == 0:
            item.status = 'OUT_OF_STOCK'
        elif new_qty <= (item.minThreshold or 0):
            item.status = 'LOW_STOCK'
        else:
            item.status = 'IN_STOCK'
        item.save(update_fields=['quantityInStock', 'totalValueETB', 'status'])

        StockBinCardEntry.objects.create(
            itemId=str(item.id),
            itemCode=item.itemCode,
            itemName=item.name,
            voucherType='AUDIT_ADJUSTMENT',
            voucherNumber=f"ADJ-{uuid.uuid4().hex[:12].upper()}",
            warehouseLocation=item.warehouseLocation,
            quantityIn=max(0, delta),
            quantityOut=max(0, -delta),
            balanceStock=new_location_balance,
            performedBy=request.user.get_full_name() or request.user.username,
            remarks=reason,
        )
        self.record_mms_event('STOCK_ADJUSTED', item, before)

        return Response(self.get_serializer(item).data)


class MaterialRequisitionViewSet(MMSViewSet):
    """
    Model 20 / 22 requisitions.

    Stock is issued only on dispatch, after a separate approval. Neither state
    transition can be performed by the requester or by the same approver.
    """
    queryset = MaterialRequisition.objects.all().order_by('-id')
    serializer_class = MaterialRequisitionSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.request.user.role in {'INSTRUCTOR', 'TEACHER'}:
            return queryset.filter(requesterId=str(self.request.user.pk))
        return queryset

    def perform_create(self, serializer):
        user = self.request.user
        instance = serializer.save(
            requesterId=str(user.pk),
            requesterName=user.get_full_name() or user.username,
            requesterRole=user.role,
            createdBy=user,
        )
        self.record_mms_event('CREATED', instance)
        return instance

    @staticmethod
    def _find_inventory(raw_item_id):
        """Safely look up an inventory item; old/demo ids may not be numeric."""
        try:
            return MaterialInventoryItem.objects.select_for_update().filter(id=raw_item_id).first()
        except (ValueError, TypeError):
            return None

    @transaction.atomic
    def perform_update(self, serializer):
        requisition = MaterialRequisition.objects.select_for_update().get(pk=serializer.instance.pk)
        old_status = requisition.status
        new_status = serializer.validated_data.get('status', old_status)
        changed_fields = set(serializer.validated_data) - {'status', 'remarks'}
        if changed_fields:
            raise DRFValidationError({'error': 'Requisition details are immutable after submission.'})
        if new_status == old_status:
            return super().perform_update(serializer)

        actor = self.request.user
        if old_status == 'PENDING_APPROVAL' and new_status in {'APPROVED', 'REJECTED'}:
            if requisition.requesterId == str(actor.pk):
                raise DRFValidationError({'error': 'The requester cannot approve or reject their own requisition.'})
            if new_status == 'REJECTED' and not (serializer.validated_data.get('remarks') or '').strip():
                raise DRFValidationError({'remarks': 'A rejection reason is required.'})
            if new_status == 'APPROVED':
                instance = serializer.save(
                    approvedBy=actor.get_full_name() or actor.username,
                    approvedByUser=actor,
                )
                self.record_mms_event('APPROVED', instance)
            else:
                super().perform_update(serializer)
            return

        if old_status != 'APPROVED' or new_status != 'DISPATCHED':
            raise DRFValidationError({'status': f'Invalid requisition transition: {old_status} -> {new_status}.'})
        if requisition.approvedByUser_id is None:
            raise DRFValidationError({'status': 'This requisition has no recorded approver and requires review before dispatch.'})
        if requisition.approvedByUser_id == actor.pk:
            raise DRFValidationError({'status': 'A different authorized user must dispatch an approved requisition.'})

        # Official Model 22 issue-note number
        if not requisition.dispatchVoucherNumber:
            requisition.dispatchVoucherNumber = f"M22-{timezone.now().year}-{requisition.id:04d}"
        voucher_number = requisition.dispatchVoucherNumber

        requisition.status = 'DISPATCHED'
        requisition.dispatchedByUser = actor
        if 'remarks' in serializer.validated_data:
            requisition.remarks = serializer.validated_data['remarks']
        requisition.save(update_fields=['status', 'dispatchVoucherNumber', 'dispatchedByUser', 'remarks'])

        lines = list(requisition.items.all())

        # 1) Validate ALL lines first so we never half-issue a requisition
        shortages = []
        resolved = []
        requested_by_item = {}
        for line in lines:
            inv = self._find_inventory(line.itemId)
            if inv is None:
                raise DRFValidationError({
                    'items': f'{line.itemCode} is not in the stock catalog. Route this requisition through procurement.'
                })
            if line.quantityRequested <= 0:
                raise DRFValidationError({'items': f'{line.itemCode} must have a positive requested quantity.'})
            if line.itemCode != inv.itemCode:
                raise DRFValidationError({'items': f'{line.itemCode} does not match the catalog item.'})
            requested_by_item[inv.id] = requested_by_item.get(inv.id, 0) + line.quantityRequested
            resolved.append((line, inv))

        warehouse_balances = {}
        for _, inv in resolved:
            if inv.id in warehouse_balances:
                continue
            item_rows = list(StockBinCardEntry.objects.select_for_update().filter(itemId=str(inv.id)))
            location_rows = [entry for entry in item_rows if entry.warehouseLocation == inv.warehouseLocation]
            warehouse_balances[inv.id] = (
                sum((entry.quantityIn or 0) - (entry.quantityOut or 0) for entry in location_rows)
                if location_rows else (inv.quantityInStock or 0) if not item_rows else 0
            )
            available = warehouse_balances[inv.id]
            requested = requested_by_item[inv.id]
            global_available = inv.quantityInStock or 0
            if available < requested or global_available < requested:
                shortages.append(
                    f"{inv.itemCode} - {inv.name}: only {min(available, global_available)} available "
                    f"in its assigned warehouse and catalog balance, {requested} requested"
                )
        if shortages:
            raise DRFValidationError({
                'error': 'Insufficient stock to issue this requisition. Create a procurement request instead.',
                'details': shortages,
            })

        # 2) Deduct stock + write OUT bin-card entries
        for line, inv in resolved:
            qty = line.quantityRequested
            warehouse_balances[inv.id] -= qty
            inv.quantityInStock = (inv.quantityInStock or 0) - qty

            if inv.quantityInStock <= 0:
                inv.status = 'OUT_OF_STOCK'
            elif inv.quantityInStock <= (inv.minThreshold or 0):
                inv.status = 'LOW_STOCK'
            else:
                inv.status = 'IN_STOCK'

            inv.totalValueETB = inv.quantityInStock * (inv.unitCostETB or 0)
            inv.save(update_fields=['quantityInStock', 'status', 'totalValueETB'])

            StockBinCardEntry.objects.create(
                itemId=str(inv.id),
                itemCode=inv.itemCode,
                itemName=inv.name,
                voucherType='MODEL_20_ISSUE',
                voucherNumber=voucher_number,
                warehouseLocation=inv.warehouseLocation,
                quantityIn=0,
                quantityOut=qty,
                balanceStock=warehouse_balances[inv.id],
                performedBy=actor.get_full_name() or actor.username,
                remarks=f"Issued via Model 22 to {requisition.requesterName}",
            )
        self.record_mms_event('DISPATCHED', requisition)


class FixedAssetItemViewSet(MMSViewSet):
    queryset = FixedAssetItem.objects.all().order_by('-id')
    serializer_class = FixedAssetItemSerializer


class GoodsReceivingRecordViewSet(MMSViewSet):
    queryset = GoodsReceivingRecord.objects.all().order_by('-id')
    serializer_class = GoodsReceivingRecordSerializer

    @transaction.atomic
    def perform_create(self, serializer):
        actor = self.request.user
        if actor.role not in {'STOREKEEPER', 'ADMIN'} and not actor.is_superuser:
            raise PermissionDenied('Model 19 receipt must be recorded by a storekeeper independent of procurement.')
        po = PurchaseOrder.objects.select_for_update().filter(
            poNumber=serializer.validated_data.get('poNumber')
        ).first()
        if po is None:
            raise DRFValidationError({'poNumber': 'A valid purchase order is required for receiving.'})
        lifecycle_events = {
            event.action: event
            for event in MMSAuditEvent.objects.filter(
                record_type=po._meta.label,
                record_id=str(po.pk),
                action__in=['CREATED', 'PO_APPROVED', 'PO_ISSUED'],
            )
        }
        if set(lifecycle_events) != {'CREATED', 'PO_APPROVED', 'PO_ISSUED'}:
            raise DRFValidationError({
                'poNumber': 'Purchase-order maker, approver, and issuer must be identifiable before receipt.'
            })
        if any(event.actor_id is None or event.actor_id == actor.pk for event in lifecycle_events.values()):
            raise PermissionDenied('The receiver must be distinct from the purchase-order maker, approver, and issuer.')
        record = serializer.save(receivedBy=self.request.user.get_full_name() or self.request.user.username)
        self.record_mms_event('POSTED', record)


class UniversityVendorViewSet(MMSViewSet):
    queryset = UniversityVendor.objects.all().order_by('-id')
    serializer_class = UniversityVendorSerializer


class PurchaseOrderViewSet(MMSViewSet):
    queryset = PurchaseOrder.objects.all().order_by('-id')
    serializer_class = PurchaseOrderSerializer

    @transaction.atomic
    def perform_create(self, serializer):
        if serializer.validated_data.get('status', 'DRAFT') != 'DRAFT':
            raise DRFValidationError({'status': 'Purchase orders must be created as DRAFT.'})
        serializer.save(status='DRAFT')
        self.record_mms_event('CREATED', serializer.instance)

    @transaction.atomic
    def perform_update(self, serializer):
        po = PurchaseOrder.objects.select_for_update().get(pk=serializer.instance.pk)
        actor = self.request.user
        requested_status = serializer.validated_data.get('status')
        if requested_status is None or requested_status == po.status:
            if po.status != 'DRAFT':
                raise DRFValidationError({
                    'status': 'Only draft purchase orders may be edited; issued orders require a formal amendment.'
                })
            return super().perform_update(serializer)

        if set(serializer.validated_data) != {'status'}:
            raise DRFValidationError({
                'detail': 'Purchase-order state transitions cannot be combined with document edits.'
            })

        creator_event = MMSAuditEvent.objects.filter(
            record_type=po._meta.label,
            record_id=str(po.pk),
            action='CREATED',
        ).order_by('timestamp', 'id').first()
        if creator_event is None:
            raise DRFValidationError({
                'status': 'This legacy purchase order has no recorded maker; its transition requires independent review.'
            })
        if creator_event.actor_id is None:
            raise DRFValidationError({
                'status': 'This purchase order has no identifiable maker; its transition requires independent review.'
            })
        if requested_status == 'FINANCE_APPROVED' and po.status == 'DRAFT':
            if actor.role not in {'PROCUREMENT_FINANCE', 'ADMIN'}:
                raise PermissionDenied('Only Procurement & Finance may approve a draft purchase order.')
            if creator_event.actor_id == actor.pk:
                raise PermissionDenied('The purchase-order maker cannot approve their own order.')
            instance = serializer.save(approvedBy=actor.get_full_name() or actor.username)
            self.record_mms_event('PO_APPROVED', instance, self._audit_snapshot(po))
            return

        if requested_status == 'ISSUED_TO_VENDOR' and po.status == 'FINANCE_APPROVED':
            if actor.role not in {'MATERIAL_MANAGER', 'ADMIN'}:
                raise PermissionDenied('Only the authorized purchasing manager may issue an approved purchase order.')
            approval_event = MMSAuditEvent.objects.filter(
                record_type=po._meta.label,
                record_id=str(po.pk),
                action='PO_APPROVED',
            ).order_by('-timestamp', '-id').first()
            if approval_event is None:
                raise DRFValidationError({'status': 'The purchase order has no recorded finance approval.'})
            if approval_event.actor_id is None:
                raise DRFValidationError({'status': 'The finance approver is not identifiable; the order cannot be issued.'})
            if actor.pk in {creator_event.actor_id, approval_event.actor_id}:
                raise PermissionDenied('The issuer must differ from both the purchase-order maker and approver.')
            instance = serializer.save()
            self.record_mms_event('PO_ISSUED', instance, self._audit_snapshot(po))
            return

        raise DRFValidationError({
            'status': f'Invalid purchase-order transition: {po.status} -> {requested_status}.'
        })


class AssetDisposalRecordViewSet(MMSViewSet):
    queryset = AssetDisposalRecord.objects.all().order_by('-id')
    serializer_class = AssetDisposalRecordSerializer


class HazardousMaterialRecordViewSet(MMSViewSet):
    queryset = HazardousMaterialRecord.objects.all().order_by('-id')
    serializer_class = HazardousMaterialRecordSerializer


class StockBinCardEntryViewSet(MMSViewSet):
    queryset = StockBinCardEntry.objects.all().order_by('-timestamp')
    serializer_class = StockBinCardEntrySerializer


class DepartmentStoreBudgetViewSet(MMSViewSet):
    queryset = DepartmentStoreBudget.objects.all().order_by('-id')
    serializer_class = DepartmentStoreBudgetSerializer


class DonationGrantAssetViewSet(MMSViewSet):
    queryset = DonationGrantAsset.objects.all().order_by('-id')
    serializer_class = DonationGrantAssetSerializer


class WarehouseViewSet(MMSViewSet):
    queryset = Warehouse.objects.all().order_by('campus', 'name')
    serializer_class = WarehouseSerializer

    def perform_update(self, serializer):
        warehouse = serializer.instance
        if serializer.validated_data.get('name', warehouse.name) != warehouse.name:
            referenced = (
                MaterialInventoryItem.objects.filter(warehouseLocation=warehouse.name).exists()
                or StockBinCardEntry.objects.filter(warehouseLocation=warehouse.name).exists()
                or InterStoreTransferRecord.objects.filter(
                    Q(sourceWarehouse=warehouse.name) | Q(destinationWarehouse=warehouse.name)
                ).exists()
                or PropertyReturnRecord.objects.filter(warehouseLocation=warehouse.name).exists()
            )
            if referenced:
                raise DRFValidationError({
                    'name': 'Warehouse names cannot change after ledger or voucher records reference them.'
                })
        if warehouse.isActive and serializer.validated_data.get('isActive') is False:
            pending_transfer = InterStoreTransferRecord.objects.filter(status='IN_TRANSIT').filter(
                Q(sourceWarehouse=warehouse.name) | Q(destinationWarehouse=warehouse.name)
            ).exists()
            if pending_transfer:
                raise DRFValidationError({
                    'isActive': 'Complete or cancel pending transfers before deactivating this warehouse.'
                })
        super().perform_update(serializer)


class MMSDepartmentViewSet(MMSViewSet):
    queryset = MMSDepartment.objects.all()
    serializer_class = MMSDepartmentSerializer

    def update(self, request, *args, **kwargs):
        try:
            with transaction.atomic():
                return super().update(request, *args, **kwargs)
        except ProtectedError:
            return Response(
                {'detail': 'This operational unit is still referenced by protected records. Reassign or remove those references before changing it.'},
                status=status.HTTP_409_CONFLICT,
            )
        except IntegrityError:
            return Response(
                {'detail': 'This operational unit cannot be changed while related records still reference it.'},
                status=status.HTTP_409_CONFLICT,
            )

    def perform_update(self, serializer):
        department = serializer.instance
        if (
            department.isActive
            and serializer.validated_data.get('isActive') is False
            and User.objects.filter(mmsUnit=department).exists()
        ):
            raise DRFValidationError({
                'isActive': 'Reassign users from this operational unit before deactivating it.'
            })

        code = serializer.validated_data.get('code', department.code)
        name = serializer.validated_data.get('name', department.name)
        if (code != department.code or name != department.name) and (
            MaterialInventoryItem.objects.filter(department=department.code).exists()
            or HazardousMaterialRecord.objects.filter(department=department.code).exists()
            or MaterialRequisition.objects.filter(department__in=[department.code, department.name]).exists()
            or User.objects.filter(department__in=[department.code, department.name]).exists()
        ):
            raise DRFValidationError({
                'code': 'Department code and name cannot change while user or MMS records reference them.'
            })
        super().perform_update(serializer)


class MMSItemCategoryViewSet(MMSViewSet):
    queryset = MMSItemCategory.objects.all()
    serializer_class = MMSItemCategorySerializer

    def perform_update(self, serializer):
        category = serializer.instance
        if serializer.validated_data.get('code', category.code) != category.code and MaterialInventoryItem.objects.filter(
            category=category.code
        ).exists():
            raise DRFValidationError({
                'code': 'Category codes cannot change while inventory records reference them.'
            })
        super().perform_update(serializer)


class InterStoreTransferRecordViewSet(MMSViewSet):
    queryset = InterStoreTransferRecord.objects.all().order_by('-id')
    serializer_class = InterStoreTransferRecordSerializer

    @transaction.atomic
    def perform_create(self, serializer):
        actor = self.request.user
        actor_name = actor.get_full_name() or actor.username
        transfer = serializer.save(
            initiatedBy=actor_name,
            status='IN_TRANSIT',
        )
        self.record_mms_event('CREATED', transfer)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def receive(self, request, pk=None):
        self.get_object()
        transfer = InterStoreTransferRecord.objects.select_for_update().get(pk=pk)
        if transfer.status != 'IN_TRANSIT':
            raise DRFValidationError({'status': 'Only in-transit transfers can be received.'})
        creator_event = MMSAuditEvent.objects.filter(
            record_type=transfer._meta.label,
            record_id=str(transfer.pk),
            action='CREATED',
        ).order_by('timestamp', 'id').first()
        if creator_event is None or creator_event.actor_id is None:
            raise DRFValidationError({'status': 'Transfer initiator is not identifiable; receipt is blocked.'})
        if creator_event.actor_id == request.user.pk:
            raise PermissionDenied('The transfer initiator cannot confirm receipt at the destination.')

        source = Warehouse.objects.filter(name=transfer.sourceWarehouse, isActive=True).first()
        destination = Warehouse.objects.filter(name=transfer.destinationWarehouse, isActive=True).first()
        if source is None or destination is None:
            raise DRFValidationError({'detail': 'Both transfer warehouses must remain active to post receipt.'})

        requested_by_item = {}
        for item in transfer.items.all():
            requested_by_item[item.itemId] = requested_by_item.get(item.itemId, 0) + item.quantity

        for item_id, quantity in requested_by_item.items():
            inventory = MaterialInventoryItem.objects.select_for_update().get(pk=item_id)
            item_rows = list(StockBinCardEntry.objects.select_for_update().filter(itemId=str(inventory.id)))
            source_rows = [row for row in item_rows if row.warehouseLocation == transfer.sourceWarehouse]
            if source_rows:
                source_balance = sum((row.quantityIn or 0) - (row.quantityOut or 0) for row in source_rows)
            elif not item_rows and inventory.warehouseLocation == transfer.sourceWarehouse:
                source_balance = inventory.quantityInStock or 0
                StockBinCardEntry.objects.create(
                    itemId=str(inventory.id),
                    itemCode=inventory.itemCode,
                    itemName=inventory.name,
                    voucherType='OPENING_BALANCE_CARRY_FORWARD',
                    voucherNumber=f'OPENING-{inventory.id}',
                    warehouseLocation=transfer.sourceWarehouse,
                    quantityIn=source_balance,
                    quantityOut=0,
                    balanceStock=source_balance,
                    performedBy=request.user.get_full_name() or request.user.username,
                    remarks='Legacy catalog quantity recorded as the opening warehouse-ledger balance.',
                )
            else:
                source_balance = 0
            if source_balance < quantity:
                raise DRFValidationError({
                    'items': f'Insufficient source balance for {inventory.itemCode}: '
                    f'{source_balance} available, {quantity} requested.'
                })

            destination_rows = [row for row in item_rows if row.warehouseLocation == transfer.destinationWarehouse]
            destination_balance = sum(
                (row.quantityIn or 0) - (row.quantityOut or 0)
                for row in destination_rows
            )
            if not item_rows and inventory.warehouseLocation == transfer.destinationWarehouse:
                destination_balance = inventory.quantityInStock or 0
                StockBinCardEntry.objects.create(
                    itemId=str(inventory.id),
                    itemCode=inventory.itemCode,
                    itemName=inventory.name,
                    voucherType='OPENING_BALANCE_CARRY_FORWARD',
                    voucherNumber=f'OPENING-{inventory.id}',
                    warehouseLocation=transfer.destinationWarehouse,
                    quantityIn=destination_balance,
                    quantityOut=0,
                    balanceStock=destination_balance,
                    performedBy=request.user.get_full_name() or request.user.username,
                    remarks='Legacy catalog quantity recorded as the opening warehouse-ledger balance.',
                )
            common = {
                'itemId': str(inventory.id),
                'itemCode': inventory.itemCode,
                'itemName': inventory.name,
                'voucherNumber': transfer.transferNumber,
                'performedBy': request.user.get_full_name() or request.user.username,
            }
            StockBinCardEntry.objects.create(
                **common,
                voucherType='MODEL_21_TRANSFER_OUT',
                warehouseLocation=transfer.sourceWarehouse,
                quantityIn=0,
                quantityOut=quantity,
                balanceStock=source_balance - quantity,
                remarks=f'Transferred to {transfer.destinationWarehouse}',
            )
            StockBinCardEntry.objects.create(
                **common,
                voucherType='MODEL_21_TRANSFER_IN',
                warehouseLocation=transfer.destinationWarehouse,
                quantityIn=quantity,
                quantityOut=0,
                balanceStock=destination_balance + quantity,
                remarks=f'Transferred from {transfer.sourceWarehouse}',
            )
        before = self._audit_snapshot(transfer)
        transfer.status = 'COMPLETED'
        transfer.receivedBy = request.user.get_full_name() or request.user.username
        transfer.receivedDate = timezone.localdate()
        transfer.save(update_fields=['status', 'receivedBy', 'receivedDate'])
        self.record_mms_event('TRANSFER_POSTED', transfer, before)
        return Response(self.get_serializer(transfer).data)


class PropertyReturnRecordViewSet(MMSViewSet):
    queryset = PropertyReturnRecord.objects.all().order_by('-id')
    serializer_class = PropertyReturnRecordSerializer

    @transaction.atomic
    def perform_create(self, serializer):
        record = serializer.save(
            receivedBy=self.request.user.get_full_name() or self.request.user.username
        )
        items = list(record.items.all())

        if not items:
            raise DRFValidationError({'items': 'No returned items were saved.'})

        for index, item in enumerate(items, start=1):
            if item.restockDecision == 'SEND_TO_MAINTENANCE':
                notes = getattr(record, 'notes', None) or 'Needs bench testing'
                MaintenanceWorkOrder.objects.create(
                    orderNumber=f"WO-{timezone.now().year}-{record.id:04d}-{index}",
                    equipmentName=item.itemName,
                    location=record.warehouseLocation,
                    reportedBy=record.receivedBy,
                    reportedDepartment=record.department,
                    faultDescription=f"Returned in condition: {item.condition}. Notes: {notes}",
                    urgency='MEDIUM',
                    status='REPORTED',
                    estimatedCostETB=0,  # not estimated yet
                )

            elif item.restockDecision == 'RESTOCK_TO_STORE':
                inv = MaterialRequisitionViewSet._find_inventory(item.itemId)
                if inv is None:
                    raise DRFValidationError({'items': f"Item in row {index} was not found in the catalog."})
                if inv.itemCode != item.itemCode:
                    raise DRFValidationError({'items': f"Item code in row {index} does not match the catalog item."})
                if item.quantity <= 0:
                    raise DRFValidationError({'items': f"Quantity must be above 0 in row {index}."})

                item_rows = list(StockBinCardEntry.objects.select_for_update().filter(itemId=str(inv.id)))
                location_rows = [entry for entry in item_rows if entry.warehouseLocation == record.warehouseLocation]
                if location_rows:
                    location_balance = sum(
                        (entry.quantityIn or 0) - (entry.quantityOut or 0)
                        for entry in location_rows
                    )
                elif not item_rows and inv.warehouseLocation == record.warehouseLocation:
                    location_balance = inv.quantityInStock or 0
                else:
                    location_balance = 0
                inv.quantityInStock = (inv.quantityInStock or 0) + item.quantity
                inv.status = 'IN_STOCK' if inv.quantityInStock > (inv.minThreshold or 0) else 'LOW_STOCK'
                inv.totalValueETB = inv.quantityInStock * (inv.unitCostETB or 0)
                inv.save(update_fields=['quantityInStock', 'status', 'totalValueETB'])

                StockBinCardEntry.objects.create(
                    itemId=str(inv.id),
                    itemCode=inv.itemCode,
                    itemName=inv.name,
                    voucherType='MODEL_23_RETURN',
                    voucherNumber=record.voucherNumber,
                    warehouseLocation=record.warehouseLocation,
                    quantityIn=item.quantity,
                    quantityOut=0,
                    balanceStock=location_balance + item.quantity,
                    performedBy=record.receivedBy,
                    remarks=f"Returned by {record.returnerName}",
                )
        self.record_mms_event('RETURN_POSTED', record)



class CampusGatePassRecordViewSet(MMSViewSet):
    queryset = CampusGatePassRecord.objects.all().order_by('-id')
    serializer_class = CampusGatePassRecordSerializer


class MaintenanceWorkOrderViewSet(MMSViewSet):
    queryset = MaintenanceWorkOrder.objects.all().order_by('-id')
    serializer_class = MaintenanceWorkOrderSerializer



class PhysicalAuditEntryViewSet(MMSViewSet):
    queryset = PhysicalAuditEntry.objects.all().order_by('-id')
    serializer_class = PhysicalAuditEntrySerializer

    def create(self, request, *args, **kwargs):
        raise PermissionDenied('Audit entries are created only as part of a server-generated session snapshot.')

    def get_object(self):
        queryset = self.filter_queryset(self.get_queryset())
        pk = self.kwargs.get('pk')

        # 1. Try finding by actual primary key
        try:
            obj = queryset.get(pk=pk)
        except (ValueError, queryset.model.DoesNotExist):
            obj = None

        # 2. If not found, look up by itemId (because frontend sends itemId)
        if obj is None:
            obj = queryset.filter(itemId=pk).order_by('-id').first()

        if obj is None:
            raise NotFound("No audit entry found for this ID.")

        self.check_object_permissions(self.request, obj)
        return obj

    @action(detail=False, methods=['post'])
    @transaction.atomic
    def generate_audit(self, request):
        now = timezone.now()
        session, created = PhysicalAuditSession.objects.get_or_create(
            status=PhysicalAuditSession.OPEN,
            defaults={
                'sessionCode': f"PA-{now:%Y%m%d-%H%M%S%f}",
                'title': f"Physical Inventory Count - {now:%Y-%m-%d}",
                'openedBy': request.user,
            },
        )
        if not created:
            return Response(PhysicalAuditSessionSerializer(session).data)
        entries = [
            PhysicalAuditEntry(
                auditSession=session,
                itemId=str(item.id),
                itemCode=item.itemCode,
                itemName=item.name,
                warehouse=item.warehouseLocation,
                systemStock=item.quantityInStock or 0,
                physicalCount=0,
                variance=0,
                unitCostETB=item.unitCostETB or 0,
                varianceValueETB=0,
                auditorName=request.user.get_full_name() or request.user.username,
                reconciliationStatus='PENDING_REVIEW',
                isCounted=False,
            )
            for item in MaterialInventoryItem.objects.all()
        ]
        PhysicalAuditEntry.objects.bulk_create(entries)
        self.record_mms_event('AUDIT_SESSION_OPENED', session)
        return Response(PhysicalAuditSessionSerializer(session).data, status=status.HTTP_201_CREATED)

    def get_queryset(self):
        queryset = super().get_queryset().select_related('auditSession', 'countedBy')
        session_id = self.request.query_params.get('session_id')
        if session_id:
            return queryset.filter(auditSession_id=session_id)
        active_session = PhysicalAuditSession.objects.filter(status=PhysicalAuditSession.OPEN).first()
        if active_session:
            return queryset.filter(auditSession=active_session)
        latest_session = PhysicalAuditSession.objects.first()
        if latest_session:
            return queryset.filter(auditSession=latest_session)
        return queryset.filter(auditSession__isnull=True)


class PhysicalAuditSessionViewSet(MMSViewSet):
    queryset = PhysicalAuditSession.objects.all()
    serializer_class = PhysicalAuditSessionSerializer
    http_method_names = ['get', 'post', 'head', 'options']

    def create(self, request, *args, **kwargs):
        raise PermissionDenied('Open audit sessions through the inventory snapshot action.')

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def close(self, request, pk=None):
        session = PhysicalAuditSession.objects.select_for_update().get(pk=pk)
        if session.status == PhysicalAuditSession.CLOSED:
            raise DRFValidationError({'status': 'This audit session is already closed.'})
        entries = session.entries.all()
        if entries.filter(isCounted=False).exists():
            raise DRFValidationError({'detail': 'Count every snapshot entry before closing this session.'})
        if entries.exclude(reconciliationStatus='RECONCILED').exists():
            raise DRFValidationError({'detail': 'Independently reconcile every counted entry before closing.'})
        before = self._audit_snapshot(session)
        session.status = PhysicalAuditSession.CLOSED
        session.closedAt = timezone.now()
        session.closedBy = request.user
        session.save(update_fields=['status', 'closedAt', 'closedBy'])
        self.record_mms_event('AUDIT_SESSION_CLOSED', session, before)
        return Response(self.get_serializer(session).data)


class MMSAuditEventViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = MMSAuditEvent.objects.select_related('actor').all()
    serializer_class = MMSAuditEventSerializer
    permission_classes = [MMSRolePermission]


# =====================================================================
# HARDWARE & IOT VIEWSETS
# =====================================================================

class SmartIoTDeviceViewSet(BaseViewSet):
    queryset = SmartIoTDevice.objects.all().order_by('-id')
    serializer_class = SmartIoTDeviceSerializer

    def check_permissions(self, request):
        super().check_permissions(request)
        if request.method not in permissions.SAFE_METHODS and request.user.role not in CAMERA_ROLES:
            self.permission_denied(request, message='You are not allowed to manage devices.')

    @action(detail=True, methods=['post'])
    def toggle_relay(self, request, pk=None):
        device = self.get_object()
        new_state = request.data.get('relayState')
        if new_state:
            device.relayState = new_state
            device.save()
            return Response({'status': 'Relay updated', 'relayState': new_state})
        return Response({'error': 'relayState required'}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['post'])
    def connect_camera(self, request):
        ip = str(request.data.get('ipAddress') or '').strip()
        username = request.data.get('username') or ''
        password = request.data.get('password') or ''

        if not ip or not username or not password:
            return Response({'error': 'IP, username and password are required.'}, status=400)
        if not is_private_ip(ip):
            return Response({'error': 'Only local network (private) IP addresses are allowed.'}, status=400)

        try:
            r = camera_get(ip, username, password, SNAPSHOT_PATH)
        except requests.exceptions.RequestException:
            return Response({'error': 'Camera unreachable. Check the IP and network.'}, status=400)

        if r.status_code == 401:
            return Response({'error': 'Wrong camera username or password.'}, status=400)
        if r.status_code != 200 or 'image' not in r.headers.get('Content-Type', ''):
            return Response({'error': f'Unexpected response from camera (HTTP {r.status_code}).'}, status=400)

        device, _ = SmartIoTDevice.objects.update_or_create(
            deviceCode=f"CAM-{ip.replace('.', '-')}",
            defaults={
                'ipAddress': ip,
                'name': 'University Security Camera',
                'deviceType': 'SECURITY_CAMERA',
                'campus': 'Tulu Awulia (Main)',
                'buildingBlock': 'Main Gate',
                'roomOrZone': 'Entrance',
                'protocol': 'RTSP_STREAM',
                'status': 'ONLINE',
                'relayState': 'LOCKED',
                'cameraUsernameEnc': encrypt(username),
                'cameraPasswordEnc': encrypt(password),
            },
        )
        return Response({'message': 'Camera connected.', 'deviceId': device.id, 'ipAddress': ip})

    @action(detail=True, methods=['get'])
    def snapshot(self, request, pk=None):
        if request.user.role not in CAMERA_ROLES:
            return Response({'error': 'You are not allowed to view cameras.'}, status=403)

        device = self.get_object()
        if not device.cameraUsernameEnc or not device.cameraPasswordEnc:
            return Response({'error': 'No camera credentials saved for this device.'}, status=400)
        if not is_private_ip(str(device.ipAddress)):
            return Response({'error': 'Invalid camera IP.'}, status=400)

        try:
            r = camera_get(device.ipAddress, decrypt(device.cameraUsernameEnc),
                           decrypt(device.cameraPasswordEnc), SNAPSHOT_PATH)
        except requests.exceptions.RequestException:
            return Response({'error': 'Camera offline.'}, status=502)

        if r.status_code != 200 or 'image' not in r.headers.get('Content-Type', ''):
            return Response({'error': 'Camera rejected the request.'}, status=502)

        resp = HttpResponse(r.content, content_type='image/jpeg')
        resp['Cache-Control'] = 'no-store'
        return resp

    @action(
        detail=True,
        methods=['get'],
        authentication_classes=[QueryStringJWTAuth, JWTAuthentication],
    )
    def video_stream(self, request, pk=None):
        """
        Real-time MJPEG proxy for Dahua cameras.

        Browser uses it via:
            <img src="/api/iot/devices/{id}/video_stream/?token=<access_token>">

        Auth: accepts either `?token=<jwt>` (for <img>) or the normal
        `Authorization: Bearer <jwt>` header (for curl / debugging).
        Only ADMIN and MATERIAL_MANAGER can view streams.
        """
        if request.user.role not in CAMERA_ROLES:
            return Response({'error': 'Not authorized'}, status=403)

        device = self.get_object()
        if device.deviceType != 'SECURITY_CAMERA':
            return Response({'error': 'Not a camera device'}, status=400)

        if not device.cameraUsernameEnc or not device.cameraPasswordEnc:
            return Response({'error': 'No camera credentials saved for this device.'}, status=400)

        if not is_private_ip(str(device.ipAddress)):
            return Response({'error': 'Invalid camera IP.'}, status=400)

        try:
            upstream = camera_stream(
                str(device.ipAddress),
                decrypt(device.cameraUsernameEnc),
                decrypt(device.cameraPasswordEnc),
            )

            if upstream.status_code != 200:
                upstream.close()
                return Response(
                    {'error': f'Camera returned HTTP {upstream.status_code}'},
                    status=502,
                )

            def event_stream():
                try:
                    for chunk in upstream.iter_content(chunk_size=8192):
                        if chunk:
                            yield chunk
                except Exception as exc:
                    print(f"[video_stream] stream error: {type(exc).__name__}: {exc}")
                finally:
                    upstream.close()

            response = StreamingHttpResponse(
                event_stream(),
                content_type='multipart/x-mixed-replace; boundary=--jpgboundary',
            )
            response['Cache-Control'] = 'no-cache, no-store, must-revalidate'
            response['Pragma'] = 'no-cache'
            response['Expires'] = '0'
            response['X-Accel-Buffering'] = 'no'  # nginx: don't buffer MJPEG
            return response

        except requests.exceptions.RequestException as exc:
            return Response(
                {'error': f'Camera offline: {exc}'},
                status=502,
            )
        except Exception as exc:
            return Response({'error': str(exc)}, status=500)


class SecurityCameraFeedViewSet(BaseViewSet):
    queryset = SecurityCameraFeed.objects.all().order_by('-id')
    serializer_class = SecurityCameraFeedSerializer


class BiometricAttendanceEventViewSet(BaseViewSet):
    queryset = BiometricAttendanceEvent.objects.all().order_by('-timestamp')
    serializer_class = BiometricAttendanceEventSerializer


class IoTHardwareAlertViewSet(BaseViewSet):
    queryset = IoTHardwareAlert.objects.all().order_by('-timestamp')
    serializer_class = IoTHardwareAlertSerializer

    @action(detail=True, methods=['post'])
    def acknowledge(self, request, pk=None):
        alert = self.get_object()
        alert.isAcknowledged = True
        alert.acknowledgedBy = request.user.full_name
        alert.save()
        return Response({'status': 'Alert acknowledged'})
    # ---------- CLINIC SSO ----------
import base64 as _b64
import hashlib as _hash
import hmac as _hmac
import os as _os
import time as _time

from rest_framework.decorators import api_view as _api_view, permission_classes as _perm
from rest_framework.permissions import IsAuthenticated as _IsAuth

CARESYNC_SSO_SECRET = _os.environ.get("CARESYNC_SSO_SECRET", "")


@_api_view(["POST"])
@_perm([_IsAuth])
def clinic_sso_token(request):
    if not CARESYNC_SSO_SECRET:
        return Response({"detail": "SSO not configured"}, status=500)

    user = request.user
    sid = getattr(user, "studentId", None) or getattr(user, "student_id", None)
    if not sid:
        return Response({"detail": "Not a student account"}, status=400)

    exp = int(_time.time()) + 300
    payload = f"{sid}|{exp}"
    sig = _hmac.new(CARESYNC_SSO_SECRET.encode(), payload.encode(), _hash.sha256).hexdigest()
    token = _b64.urlsafe_b64encode(f"{payload}|{sig}".encode()).decode()
    return Response({"token": token, "studentId": sid})