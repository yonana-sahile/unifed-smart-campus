from rest_framework import viewsets, status, permissions
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.exceptions import (
    PermissionDenied,
    ValidationError as DRFValidationError,
)
from rest_framework_simplejwt.tokens import RefreshToken
from django.contrib.auth import authenticate
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db.models import Avg, Count, Q, F
from django.utils import timezone
from django.core.mail import send_mail
from django.conf import settings
from django.core.cache import cache
from django.db import IntegrityError, transaction
from .models import *
from .serializers import *
from .permissions import *
import requests
from django.http import HttpResponse
from rest_framework.exceptions import NotFound
from .camera_utils import encrypt, decrypt, is_private_ip, camera_get
from decimal import Decimal, InvalidOperation

SNAPSHOT_PATH = "/cgi-bin/snapshot.cgi?channel=1"
CAMERA_ROLES = ("ADMIN", "MATERIAL_MANAGER")
import json
import random
import secrets
import string
import uuid
import os
import cloudinary.uploader
import hashlib
import secrets

from django.db import transaction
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


def _student_course_ids(user):
    sub = Submission.objects.filter(student=user).values_list('course_id', flat=True)
    grd = Grade.objects.filter(student=user).values_list('course_id', flat=True)
    at = ExamAttempt.objects.filter(student=user).values_list('exam__course_id', flat=True)
    return set(list(sub) + list(grd) + list(at))


ACADEMIC_MUTATION_ROLES = ('INSTRUCTOR', 'DEPARTMENT_HEAD', 'DEAN', 'REGISTRAR', 'ADMIN')


def _can_manage_academic_course(user, course):
    if not getattr(user, 'is_authenticated', False):
        return False
    if getattr(user, 'role', None) in ('ADMIN', 'REGISTRAR', 'DEAN'):
        return True
    if getattr(user, 'role', None) == 'INSTRUCTOR':
        return course.instructor_id == user.id
    if getattr(user, 'role', None) == 'DEPARTMENT_HEAD':
        department = (getattr(user, 'department', None) or '').strip().casefold()
        course_department = (getattr(course, 'department', '') or '').strip().casefold()
        return bool(department and course_department == department)
    return False


# ---------- USER ----------
class UserViewSet(BaseViewSet):
    queryset = User.objects.all()
    serializer_class = UserSerializer

    def get_permissions(self):
        if self.action in ('request_password_reset', 'confirm_password_reset'):
            return [permissions.AllowAny()]
        return super().get_permissions()

    def get_queryset(self):
        user = self.request.user
        queryset = User.objects.all().order_by('id')
        if not user.is_authenticated:
            return queryset.none()
        if user.role == 'INSTRUCTOR':
            return queryset.filter(
                Q(pk=user.pk)
                | Q(grades__course__instructor=user, role='STUDENT')
                | Q(submissions__course__instructor=user, role='STUDENT')
                | Q(exam_attempts__exam__course__instructor=user, role='STUDENT')
                | Q(attendance__course__instructor=user, role='STUDENT')
            ).distinct()
        if user.role == 'STUDENT':
            if self.action == 'list':
                return queryset.filter(
                    Q(pk=user.pk)
                    | Q(role__in=('INSTRUCTOR', 'DEPARTMENT_HEAD', 'DEAN'))
                )
            return queryset.filter(pk=user.pk)
        if user.role == 'DEPARTMENT_HEAD':
            department = (user.department or '').strip()
            return queryset.filter(department__iexact=department) if department else queryset.none()
        if user.role in ('ADMIN', 'REGISTRAR', 'DEAN'):
            return queryset
        return queryset.filter(pk=user.pk)

    def get_serializer_class(self):
        if self.request.user.is_authenticated:
            if self.action in ('list', 'retrieve') and self.request.user.role == 'STUDENT':
                if self.action == 'retrieve':
                    return UserSerializer
                return StudentDirectorySerializer
            if self.action in ('list', 'retrieve') and self.request.user.role == 'INSTRUCTOR':
                return InstructorStudentSerializer
        return super().get_serializer_class()

    def create(self, request, *args, **kwargs):
        if request.user.role not in ('ADMIN', 'REGISTRAR'):
            raise PermissionDenied('Only authorized account administrators may provision users.')
        return super().create(request, *args, **kwargs)

    def _reject_password_update(self, request):
        if 'password' in request.data:
            raise DRFValidationError({
                'password': 'Use the authenticated change_password endpoint.'
            })

    def update(self, request, *args, **kwargs):
        self._reject_password_update(request)
        target = self.get_object()
        user = request.user
        if user.role not in ('ADMIN', 'REGISTRAR') and target.id != user.id:
            return Response(
                {'error': 'You can only update your own profile.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        self._reject_password_update(request)
        target = self.get_object()
        user = request.user
        if user.role not in ('ADMIN', 'REGISTRAR') and target.id != user.id:
            return Response(
                {'error': 'You can only update your own profile.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        if request.user.role not in ('ADMIN', 'REGISTRAR'):
            raise PermissionDenied('Only authorized account administrators may delete users.')

        target = self.get_object()
        role_hierarchy = {
            'STUDENT': 0,
            'INSTRUCTOR': 1,
            'LIBRARY_STAFF': 1,
            'FINANCE_OFFICER': 1,
            'MATERIAL_MANAGER': 1,
            'DEPARTMENT_HEAD': 2,
            'DEAN': 3,
            'REGISTRAR': 4,
            'ADMIN': 5,
            'AUDITOR': 3,
        }

        requester_level = role_hierarchy.get(request.user.role, 0)
        target_level = role_hierarchy.get(target.role, 0)

        if target_level >= requester_level and request.user.role != 'ADMIN':
            raise PermissionDenied(f'Cannot delete a user with role {target.role} (equal or higher authority).')

        return super().destroy(request, *args, **kwargs)

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def change_password(self, request):
        serializer = PasswordChangeSerializer(
            data=request.data,
            context={'request': request},
        )
        serializer.is_valid(raise_exception=True)
        if not request.user.check_password(serializer.validated_data['current_password']):
            raise DRFValidationError({'current_password': 'Current password is incorrect.'})

        request.user.set_password(serializer.validated_data['new_password'])
        request.user.save(update_fields=['password'])
        return Response({'message': 'Password changed successfully.'})

    @action(detail=True, methods=['put'], permission_classes=[permissions.IsAuthenticated])
    def update_user(self, request, pk=None):
        self._reject_password_update(request)
        target_user = self.get_object()
        current_user = request.user

        if (
            current_user.role not in ('ADMIN', 'REGISTRAR')
            and target_user.id != current_user.id
        ):
            return Response(
                {'error': 'You can only update your own profile.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        serializer = self.get_serializer(
            target_user,
            data=request.data,
            partial=True,
        )

        serializer.is_valid(raise_exception=True)
        serializer.save()

        return Response(serializer.data)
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

        normalized = email.casefold()
        remote_addr = (request.META.get('REMOTE_ADDR') or '').strip()
        trusted_proxy_ips = {
            value.strip()
            for value in getattr(settings, 'TRUSTED_PROXY_IPS', '')
            .split(',')
            if value.strip()
        }
        forwarded = ''
        if remote_addr in trusted_proxy_ips:
            forwarded = (
                request.META.get('HTTP_X_FORWARDED_FOR', '')
                .split(',')[0]
                .strip()
            )
        ip = forwarded or remote_addr or 'unknown'
        request_key = f'password-reset-request:{normalized}:{ip}'
        request_count = cache.get(request_key, 0)
        if request_count >= 5:
            return Response(
                {"message": "If an eligible account exists, a reset code will be sent."},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )
        cache.set(request_key, request_count + 1, timeout=3600)

        user = User.objects.filter(email__iexact=email).first()
        if not user:
            user = User.objects.filter(student_id__iexact=email).first()

        if not user:
            return Response({"message": "If an eligible account exists, a reset code will be sent."})

        PasswordResetOTP.objects.filter(email=user.email).delete()
        otp = f"{secrets.randbelow(1_000_000):06d}"
        otp_hash = hashlib.sha256(
            f"{settings.SECRET_KEY}:{otp}".encode('utf-8')
        ).hexdigest()
        PasswordResetOTP.objects.create(
            email=user.email,
            otp_hash=otp_hash,
            failed_attempts=0,
        )

        try:
            send_mail(
                'Unified Smart Campus - Password Reset',
                f'Hello {user.full_name or user.username},\n\nYour password reset code is: {otp}\n\nThis code expires in 10 minutes.',
                settings.EMAIL_HOST_USER,
                [user.email],
                fail_silently=False,
            )
        except Exception:
            PasswordResetOTP.objects.filter(email=user.email).delete()
            return Response(
                {"message": "If an eligible account exists, a reset code will be sent."}
            )

        return Response({"message": "If an eligible account exists, a reset code will be sent."})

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
            return Response(
                {"error": "Invalid reset code or account."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        with transaction.atomic():
            reset_record = (
                PasswordResetOTP.objects.select_for_update()
                .filter(email=user.email)
                .order_by('-created_at')
                .first()
            )

            if not reset_record:
                return Response(
                    {"error": "Invalid reset code or account."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            if reset_record.is_expired():
                reset_record.delete()
                return Response(
                    {"error": "Invalid reset code or account."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            if reset_record.failed_attempts >= 5:
                reset_record.delete()
                return Response(
                    {"error": "Too many invalid attempts. Request a new reset code."},
                    status=status.HTTP_429_TOO_MANY_REQUESTS,
                )

            otp_hash = hashlib.sha256(
                f"{settings.SECRET_KEY}:{otp}".encode('utf-8')
            ).hexdigest()
            if not reset_record.otp_hash or not secrets.compare_digest(reset_record.otp_hash, otp_hash):
                reset_record.failed_attempts += 1
                reset_record.save(update_fields=['failed_attempts'])
                return Response(
                    {"error": "Invalid reset code or account."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            try:
                validate_password(new_password, user=user)
            except DjangoValidationError as exc:
                return Response(
                    {'new_password': exc.messages},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            user.set_password(new_password)
            user.save(update_fields=['password'])
            reset_record.delete()

        return Response({"message": "Password reset successful."})


# ---------- COURSE ----------
class CourseViewSet(BaseViewSet):
    serializer_class = CourseSerializer

    def perform_create(self, serializer):
        user = self.request.user
        if user.role not in ACADEMIC_MUTATION_ROLES:
            raise PermissionDenied('Only authorized academic staff may create courses.')

        instructor = serializer.validated_data.get('instructor')
        if user.role == 'INSTRUCTOR':
            if instructor and instructor.id != user.id:
                raise PermissionDenied('Instructors may only create courses assigned to themselves.')
            serializer.save(instructor=user)
            return

        if user.role == 'DEPARTMENT_HEAD':
            department = (user.department or '').strip().casefold()
            if instructor and (instructor.department or '').strip().casefold() != department:
                raise PermissionDenied('Department Heads may only assign instructors from their department.')
            course_department = (serializer.validated_data.get('department') or '').strip().casefold()
            if department and course_department != department:
                raise PermissionDenied('Department Heads may only create courses in their department.')

        serializer.save()

    def perform_destroy(self, instance):
        if not _can_manage_academic_course(self.request.user, instance):
            raise PermissionDenied('You may only delete courses you are authorized to manage.')
        instance.delete()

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
        course = self.get_object()
        if not _can_manage_academic_course(request.user, course):
            raise PermissionDenied('You may only update courses you are authorized to manage.')
        denied = self._guard_instructor_change(request)
        if denied:
            return denied
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        course = self.get_object()
        if not _can_manage_academic_course(request.user, course):
            raise PermissionDenied('You may only update courses you are authorized to manage.')
        denied = self._guard_instructor_change(request)
        if denied:
            return denied
        return super().partial_update(request, *args, **kwargs)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def enroll(self, request, pk=None):
        student = request.user

        if student.role != 'STUDENT':
            return Response({'error': 'Only students can enroll'}, status=status.HTTP_403_FORBIDDEN)

        try:
            with transaction.atomic():
                course = Course.objects.select_for_update().get(pk=self.get_object().pk)

                if Grade.objects.filter(student=student, course=course).exists():
                    return Response(
                        {'error': 'You are already enrolled in this course.'},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

                if course.enrolled_students_count >= course.capacity:
                    return Response(
                        {'error': 'Course is full'},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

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
                    status='CALCULATED',
                )

                course.enrolled_students_count += 1
                course.save(update_fields=['enrolled_students_count'])
        except IntegrityError:
            return Response(
                {'error': 'You are already enrolled in this course.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        return Response({'message': 'Enrolled successfully'})


# ---------- COURSE MATERIAL ----------
class CourseMaterialViewSet(BaseViewSet):
    serializer_class = CourseMaterialSerializer

    def perform_create(self, serializer):
        course = serializer.validated_data.get('course')
        if not course or not _can_manage_academic_course(self.request.user, course):
            raise PermissionDenied('You may only add materials to courses you are authorized to manage.')
        serializer.save()

    def perform_update(self, serializer):
        course = serializer.validated_data.get('course', serializer.instance.course)
        if not _can_manage_academic_course(self.request.user, course):
            raise PermissionDenied('You may only update materials for courses you are authorized to manage.')
        serializer.save()

    def perform_destroy(self, instance):
        if not _can_manage_academic_course(self.request.user, instance.course):
            raise PermissionDenied('You may only delete materials for courses you are authorized to manage.')
        instance.delete()

    def get_queryset(self):
        user = self.request.user
        qs = CourseMaterial.objects.all().order_by('-uploaded_at')
        if not user.is_authenticated:
            return qs.none()
        if user.role == 'INSTRUCTOR':
            return qs.filter(course__instructor=user)
        if user.role == 'STUDENT':
            return qs.filter(course_id__in=_student_course_ids(user))
        if user.role in ('ADMIN', 'REGISTRAR', 'DEAN', 'DEPARTMENT_HEAD'):
            if user.role == 'DEPARTMENT_HEAD':
                department = (getattr(user, 'department', None) or '').strip()
                return qs.filter(course__department__iexact=department) if department else qs.none()
            return qs
        return qs.none()


# ---------- ANNOUNCEMENT ----------
class AnnouncementViewSet(BaseViewSet):
    queryset = Announcement.objects.all().order_by('-posted_at')
    serializer_class = AnnouncementSerializer

    def _can_manage_announcement(self, announcement=None, course=None):
        user = self.request.user
        if user.role not in ACADEMIC_MUTATION_ROLES:
            return False
        target_course = course or getattr(announcement, 'course', None)
        if target_course is None:
            return user.role in ('ADMIN', 'REGISTRAR', 'DEAN', 'DEPARTMENT_HEAD')
        return _can_manage_academic_course(user, target_course)

    def perform_create(self, serializer):
        course = serializer.validated_data.get('course')
        if not self._can_manage_announcement(course=course):
            raise PermissionDenied('You may only create announcements for courses you are authorized to manage.')
        serializer.save()

    def perform_update(self, serializer):
        course = serializer.validated_data.get('course', serializer.instance.course)
        if not self._can_manage_announcement(announcement=serializer.instance, course=course):
            raise PermissionDenied('You may only update announcements you are authorized to manage.')
        serializer.save()

    def perform_destroy(self, instance):
        if not self._can_manage_announcement(announcement=instance):
            raise PermissionDenied('You may only delete announcements you are authorized to manage.')
        instance.delete()


# ---------- ASSIGNMENT ----------
class AssignmentViewSet(BaseViewSet):
    serializer_class = AssignmentSerializer

    def perform_create(self, serializer):
        course = serializer.validated_data.get('course')
        if not course or not _can_manage_academic_course(self.request.user, course):
            raise PermissionDenied('You may only create assignments for courses you are authorized to manage.')
        serializer.save()

    def perform_update(self, serializer):
        course = serializer.validated_data.get('course', serializer.instance.course)
        if not _can_manage_academic_course(self.request.user, course):
            raise PermissionDenied('You may only update assignments for courses you are authorized to manage.')
        serializer.save()

    def perform_destroy(self, instance):
        if not _can_manage_academic_course(self.request.user, instance.course):
            raise PermissionDenied('You may only delete assignments for courses you are authorized to manage.')
        instance.delete()

    def get_queryset(self):
        user = self.request.user
        qs = Assignment.objects.all()
        if not user.is_authenticated:
            return qs.none()
        if user.role == 'INSTRUCTOR':
            return qs.filter(course__instructor=user)
        if user.role == 'STUDENT':
            return qs.filter(course_id__in=_student_course_ids(user))
        if user.role in ('ADMIN', 'REGISTRAR', 'DEAN', 'DEPARTMENT_HEAD'):
            if user.role == 'DEPARTMENT_HEAD':
                department = (getattr(user, 'department', None) or '').strip()
                return qs.filter(course__department__iexact=department) if department else qs.none()
            return qs
        return qs.none()


# ---------- SUBMISSION ----------
class SubmissionViewSet(BaseViewSet):
    serializer_class = SubmissionSerializer
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get_queryset(self):
        user = self.request.user
        qs = Submission.objects.all()
        if not user.is_authenticated:
            return qs.none()
        if user.role == 'STUDENT':
            return qs.filter(student=user)
        if user.role == 'INSTRUCTOR':
            return qs.filter(course__instructor=user)
        if user.role in ('ADMIN', 'REGISTRAR', 'DEAN', 'DEPARTMENT_HEAD'):
            if user.role == 'DEPARTMENT_HEAD':
                department = (user.department or '').strip()
                return qs.filter(
                    course__department__iexact=department
                ) if department else qs.none()
            return qs
        return qs.none()

    def perform_create(self, serializer):
        user = self.request.user
        assignment = serializer.validated_data.get('assignment')
        if user.role == 'STUDENT':
            if not assignment or not Grade.objects.filter(
                student=user,
                course=assignment.course,
            ).exists():
                raise PermissionDenied('You may only submit work for an enrolled course.')
            if timezone.now() > assignment.due_date:
                raise DRFValidationError({
                    'assignment': 'The assignment deadline has passed.',
                })
            serializer.save(
                student=user,
                student_name=user.full_name,
                course=assignment.course,
                assignment_title=assignment.title,
                status='PENDING',
                score=None,
                feedback='',
            )
        elif user.role == 'INSTRUCTOR':
            raise PermissionDenied('Instructors cannot submit student work.')
        elif user.role in ('ADMIN', 'REGISTRAR'):
            serializer.save()
        else:
            raise PermissionDenied('You are not authorized to create submissions.')

        file = self.request.FILES.get('file')
        if file and not serializer.instance.file_name:
            serializer.instance.file_name = file.name
            serializer.instance.save(update_fields=['file_name'])

    def perform_update(self, serializer):
        user = self.request.user
        submission = serializer.instance
        if user.role == 'STUDENT':
            if submission.student_id != user.id:
                raise PermissionDenied('You may only update your own submission.')
            if submission.status == 'GRADED':
                raise PermissionDenied('A graded submission cannot be changed.')
            if timezone.now() > submission.assignment.due_date:
                raise DRFValidationError({
                    'assignment': 'The assignment deadline has passed.',
                })
        elif user.role == 'INSTRUCTOR':
            if submission.course.instructor_id != user.id:
                raise PermissionDenied('You may only grade submissions for your courses.')
        elif user.role not in ('ADMIN', 'REGISTRAR'):
            raise PermissionDenied('You are not authorized to update submissions.')

        file = self.request.FILES.get('file')
        if file and not serializer.validated_data.get('file_name'):
            serializer.validated_data['file_name'] = file.name
        serializer.save()

    def perform_destroy(self, instance):
        user = self.request.user
        if user.role == 'STUDENT' or (
            user.role == 'INSTRUCTOR' and instance.course.instructor_id != user.id
        ):
            raise PermissionDenied('You are not authorized to delete this submission.')
        if user.role not in ('INSTRUCTOR', 'ADMIN', 'REGISTRAR'):
            raise PermissionDenied('You are not authorized to delete submissions.')
        instance.delete()


# ---------- QUESTION ----------
class QuestionViewSet(BaseViewSet):
    queryset = Question.objects.all()
    serializer_class = QuestionSerializer

    def get_queryset(self):
        user = self.request.user
        if user.role in ('ADMIN', 'REGISTRAR'):
            return Question.objects.all()
        if user.role == 'INSTRUCTOR':
            return Question.objects.filter(
                Q(created_by=user) | Q(exams__course__instructor=user)
            ).distinct()
        return Question.objects.none()

    def perform_create(self, serializer):
        if self.request.user.role not in ('INSTRUCTOR', 'ADMIN', 'REGISTRAR'):
            raise PermissionDenied('Only authorized academic staff may create exam questions.')
        serializer.save(created_by=self.request.user)

    def perform_update(self, serializer):
        user = self.request.user
        question = serializer.instance
        if user.role == 'INSTRUCTOR':
            if not _instructor_owns_question(question, user):
                raise PermissionDenied('You may only edit questions you own or that belong to your courses.')
        elif user.role not in ('ADMIN', 'REGISTRAR'):
            raise PermissionDenied('You are not authorized to edit exam questions.')
        serializer.save()

    def perform_destroy(self, instance):
        user = self.request.user
        if user.role == 'INSTRUCTOR':
            if not _instructor_owns_question(instance, user):
                raise PermissionDenied('You may only delete questions you own or that belong to your courses.')
        elif user.role not in ('ADMIN', 'REGISTRAR'):
            raise PermissionDenied('You are not authorized to delete exam questions.')
        instance.delete()


def _instructor_owns_question(question, user):
    if question.created_by_id == user.id:
        return not question.exams.exclude(course__instructor=user).exists()
    return (
        question.created_by_id is None
        and question.exams.exists()
        and not question.exams.exclude(course__instructor=user).exists()
    )


def _student_can_take_exam(student, exam):
    if student.role != 'STUDENT' or not exam.is_pushed:
        return False
    return Grade.objects.filter(student=student, course=exam.course).exists()


def _exam_is_open(exam, now=None):
    now = now or timezone.now()
    if exam.status in ('CLOSED', 'GRADED', 'ARCHIVED') or not exam.is_pushed:
        return False
    if now < exam.exam_date:
        return False
    return now <= exam.exam_date + timedelta(minutes=exam.duration_minutes)


def _validate_exam_answers(exam, answers):
    if not isinstance(answers, dict):
        raise DRFValidationError({'answers': 'Answers must be an object.'})

    questions = list(exam.questions.all())
    valid_indexes = {str(index) for index in range(len(questions))}
    for key, value in answers.items():
        string_key = str(key)
        if string_key not in valid_indexes:
            raise DRFValidationError({'answers': f'Unknown question index: {string_key}'})
        if value is None or isinstance(value, (dict, list)):
            raise DRFValidationError({'answers': f'Invalid answer for question {string_key}'})
        if not isinstance(value, (str, int, float, bool)):
            raise DRFValidationError({'answers': f'Invalid answer for question {string_key}'})


def _calculate_exam_score(exam, answers):
    _validate_exam_answers(exam, answers)
    score = 0
    for index, question in enumerate(exam.questions.all()):
        submitted = answers.get(str(index), answers.get(index))
        if submitted is not None:
            normalized_answer = str(submitted).strip().casefold()
            if normalized_answer == str(question.correct_answer).strip().casefold():
                score += question.marks
    return score


def _sync_exam_grade(student, exam, score):
    grade_field = None
    if exam.category == 'MID_EXAM':
        grade_field = 'mid_exam_score'
    elif exam.category == 'FINAL_EXAM':
        grade_field = 'final_exam_score'

    if grade_field is None:
        return

    grade = Grade.objects.select_for_update().filter(
        student=student,
        course=exam.course,
    ).first()
    if grade and grade.status != 'APPROVED':
        setattr(grade, grade_field, score)
        grade.total_grade = (
            grade.continuous_assessment_score
            + grade.mid_exam_score
            + grade.final_exam_score
        )
        grade.save(update_fields=[grade_field, 'total_grade'])


# ---------- EXAM ----------
class ExamViewSet(BaseViewSet):
    serializer_class = ExamSerializer

    def get_serializer_class(self):
        if self.request.user.role == 'STUDENT':
            return StudentExamSerializer
        return super().get_serializer_class()

    def get_queryset(self):
        user = self.request.user
        qs = Exam.objects.all().order_by('-created_at')
        if not user.is_authenticated:
            return qs.none()

        if user.role == 'INSTRUCTOR':
            return qs.filter(course__instructor=user)

        if user.role == 'DEPARTMENT_HEAD':
            department = (user.department or '').strip()
            return qs.filter(course__department__iexact=department) if department else qs.none()

        if user.role == 'STUDENT':
            enrolled = Grade.objects.filter(student=user).values_list(
                'course_id',
                flat=True,
            )
            return qs.filter(course_id__in=enrolled, is_pushed=True)

        if user.role in ('ADMIN', 'REGISTRAR', 'DEAN'):
            return qs
        return qs.none()

    def _require_exam_manager(self, user, exam):
        if not _can_manage_academic_course(user, exam.course):
            raise PermissionDenied('You may only manage exams for courses you are authorized to manage.')

    def _validate_question_ownership(self, user, questions):
        if user.role != 'INSTRUCTOR':
            return
        for question in questions:
            if not _instructor_owns_question(question, user):
                raise PermissionDenied('You may only attach questions you own or that belong to your courses.')

    def perform_create(self, serializer):
        user = self.request.user
        course = serializer.validated_data.get('course')
        if not course or not _can_manage_academic_course(user, course):
            raise PermissionDenied(
                'You may only create exams for courses you are authorized to manage.'
            )
        self._validate_question_ownership(user, serializer.validated_data.get('questions', []))
        serializer.save(created_by=user.full_name)

    def perform_update(self, serializer):
        user = self.request.user
        exam = serializer.instance
        course = serializer.validated_data.get('course', exam.course)
        if not _can_manage_academic_course(user, course):
            raise PermissionDenied('You may only update exams for courses you are authorized to manage.')
        self._validate_question_ownership(
            user,
            serializer.validated_data.get('questions', []),
        )
        serializer.save()

    def update(self, request, *args, **kwargs):
        if request.user.role == 'STUDENT':
            raise PermissionDenied('Students cannot modify exams.')
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        if request.user.role == 'STUDENT':
            raise PermissionDenied('Students cannot modify exams.')
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        exam = self.get_object()
        if request.user.role == 'STUDENT':
            raise PermissionDenied('Students cannot delete exams.')
        self._require_exam_manager(request.user, exam)
        return super().destroy(request, *args, **kwargs)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def submit_attempt(self, request, pk=None):
        exam = self.get_object()
        student = request.user
        if student.role != 'STUDENT':
            raise PermissionDenied('Only students can submit exam attempts.')
        if not _student_can_take_exam(student, exam):
            raise PermissionDenied('You are not enrolled or authorized to take this exam.')
        if not _exam_is_open(exam):
            raise DRFValidationError({
                'exam': 'The exam is not currently open for submission.',
            })

        answers = request.data.get('answers', {})
        if not isinstance(answers, dict):
            raise DRFValidationError({'answers': 'Answers must be an object.'})

        with transaction.atomic():
            exam = Exam.objects.select_for_update().get(pk=exam.pk)
            in_progress = ExamAttempt.objects.select_for_update().filter(
                exam=exam,
                student=student,
                status='IN_PROGRESS',
            ).order_by('started_at').first()

            if in_progress is not None:
                attempt = in_progress
                attempt.answers = answers
            else:
                recent = ExamAttempt.objects.select_for_update().filter(
                    exam=exam,
                    student=student,
                    status='SUBMITTED',
                    answers=answers,
                ).order_by('-submitted_at').first()
                if recent is not None:
                    return Response(
                        ExamAttemptSerializer(recent, context={'request': request}).data
                    )
                attempt = ExamAttempt(
                    exam=exam,
                    exam_title=exam.exam_title,
                    student=student,
                    student_name=student.full_name,
                    answers=answers,
                )

            score = _calculate_exam_score(exam, answers)
            attempt.score = score
            attempt.status = 'SUBMITTED'
            attempt.submitted_at = timezone.now()
            attempt.save()
            _sync_exam_grade(student, exam, score)
        return Response(ExamAttemptSerializer(attempt, context={'request': request}).data)

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def push(self, request, pk=None):
        exam = self.get_object()
        user = request.user
        self._require_exam_manager(user, exam)

        is_pushed = request.data.get('is_pushed', True)
        if not isinstance(is_pushed, bool):
            return Response({'error': 'is_pushed must be true or false.'}, status=status.HTTP_400_BAD_REQUEST)
        exam.is_pushed = is_pushed
        exam.status = 'ACTIVE' if is_pushed else 'DRAFT'
        exam.pushed_at = timezone.now() if is_pushed else None
        if is_pushed and not exam.created_by:
            exam.created_by = user.full_name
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
            return qs.filter(student=user)
        if user.role == 'INSTRUCTOR':
            return qs.filter(exam__course__instructor=user)
        if user.role in ('ADMIN', 'REGISTRAR', 'DEAN', 'DEPARTMENT_HEAD'):
            if user.role == 'DEPARTMENT_HEAD':
                department = (user.department or '').strip()
                return qs.filter(
                    exam__course__department__iexact=department
                ) if department else qs.none()
            return qs
        return qs.none()

    def perform_create(self, serializer):
        user = self.request.user
        if user.role != 'STUDENT':
            raise PermissionDenied('Only students may start an exam attempt.')
        exam = serializer.validated_data.get('exam')
        if not exam or not _student_can_take_exam(user, exam):
            raise PermissionDenied('You are not enrolled or authorized to take this exam.')
        if not _exam_is_open(exam):
            raise DRFValidationError({
                'exam': 'The exam is not currently open.',
            })
        serializer.save(
            student=user,
            student_name=user.full_name,
            exam_title=exam.exam_title,
            score=None,
            status='IN_PROGRESS',
            submitted_at=None,
        )

    def perform_update(self, serializer):
        user = self.request.user
        with transaction.atomic():
            attempt = ExamAttempt.objects.select_for_update().select_related('exam').get(
                pk=serializer.instance.pk
            )
            if user.role == 'STUDENT':
                if attempt.student_id != user.id:
                    raise PermissionDenied('You may only update your own attempt.')
                if attempt.status != 'IN_PROGRESS':
                    raise PermissionDenied('A submitted attempt cannot be changed.')
                if not _exam_is_open(attempt.exam):
                    raise DRFValidationError({
                        'exam': 'The exam is closed or outside its scheduled time.',
                    })
            elif user.role == 'INSTRUCTOR':
                if attempt.exam.course.instructor_id != user.id:
                    raise PermissionDenied('You may only grade attempts for your courses.')
            elif user.role not in ('ADMIN', 'REGISTRAR'):
                raise PermissionDenied('You are not authorized to update exam attempts.')

            serializer.instance = attempt
            serializer.save()

    def perform_destroy(self, instance):
        if self.request.user.role not in ('ADMIN', 'REGISTRAR'):
            raise PermissionDenied('Only authorized academic administrators may delete exam attempts.')
        instance.delete()

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def submit(self, request, pk=None):
        with transaction.atomic():
            attempt = ExamAttempt.objects.select_for_update().select_related('exam').get(
                pk=self.get_object().pk
            )
            if request.user.role != 'STUDENT' or attempt.student_id != request.user.id:
                raise PermissionDenied('Only the student who started this attempt may submit it.')
            if attempt.status != 'IN_PROGRESS':
                raise DRFValidationError({'status': 'This attempt has already been submitted.'})
            if not _exam_is_open(attempt.exam):
                raise DRFValidationError({
                    'exam': 'The exam is closed or outside its scheduled time.',
                })

            answers = request.data.get('answers', attempt.answers)
            if not isinstance(answers, dict):
                raise DRFValidationError({'answers': 'Answers must be an object.'})
            score = _calculate_exam_score(attempt.exam, answers)
            attempt.answers = answers
            attempt.score = score
            attempt.status = 'SUBMITTED'
            attempt.submitted_at = timezone.now()
            attempt.save(update_fields=['answers', 'score', 'status', 'submitted_at'])
            _sync_exam_grade(request.user, attempt.exam, score)
        return Response(self.get_serializer(attempt).data)


# ---------- GRADE ----------
class GradeViewSet(BaseViewSet):
    serializer_class = GradeSerializer

    def get_queryset(self):
        user = self.request.user
        qs = Grade.objects.all()
        if not user.is_authenticated:
            return qs.none()
        if user.role == 'STUDENT':
            return qs.filter(student=user)
        if user.role == 'INSTRUCTOR':
            return qs.filter(course__instructor=user)
        if user.role == 'DEPARTMENT_HEAD':
            department = (user.department or '').strip()
            return qs.filter(course__department__iexact=department) if department else qs.none()
        if user.role in ('ADMIN', 'REGISTRAR', 'DEAN'):
            return qs
        return qs.none()

    def perform_create(self, serializer):
        user = self.request.user
        course = serializer.validated_data.get('course')
        student = serializer.validated_data.get('student')
        if user.role == 'INSTRUCTOR':
            if not course or course.instructor_id != user.id:
                raise PermissionDenied('You may only create grades for your courses.')
            if not student or student.role != 'STUDENT':
                raise DRFValidationError({'student': 'A student account is required.'})
            serializer.save(
                student_name=student.full_name,
                course_title=course.course_title,
                course_code=course.course_code,
                credit_hours=course.credit_hours,
                semester=course.semester,
            )
        elif user.role in ('ADMIN', 'REGISTRAR'):
            serializer.save()
        else:
            raise PermissionDenied('You are not authorized to create grade records.')

    def _require_update_permission(self, request):
        if request.user.role not in (
            'INSTRUCTOR', 'ADMIN', 'REGISTRAR', 'DEAN', 'DEPARTMENT_HEAD',
        ):
            raise PermissionDenied('Students cannot modify grade records.')

        grade = self.get_object()
        if not _can_manage_academic_course(request.user, grade.course):
            raise PermissionDenied('You may only modify grades for courses you are authorized to manage.')

    def _lock_if_approved(self):
        grade = self.get_object()
        if grade.status == 'APPROVED':
            return Response(
                {'error': 'This grade is APPROVED and locked. Contact the registrar to amend.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        return None

    def update(self, request, *args, **kwargs):
        self._require_update_permission(request)
        denied = self._lock_if_approved()
        if denied:
            return denied
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        self._require_update_permission(request)
        denied = self._lock_if_approved()
        if denied:
            return denied
        return super().partial_update(request, *args, **kwargs)

    def perform_destroy(self, instance):
        user = self.request.user
        if user.role == 'INSTRUCTOR':
            if instance.course.instructor_id != user.id or instance.status == 'APPROVED':
                raise PermissionDenied('You may only delete unapproved grades for your courses.')
        elif user.role not in ('ADMIN', 'REGISTRAR'):
            raise PermissionDenied('You are not authorized to delete grade records.')
        instance.delete()

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def approve(self, request, pk=None):
        grade = self.get_object()
        user = request.user

        if user.role not in ('REGISTRAR', 'DEAN', 'DEPARTMENT_HEAD'):
            return Response(
                {'error': 'Only a Registrar, Dean, or Department Head can approve grades.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        if user.role == 'DEPARTMENT_HEAD':
            department = (user.department or '').strip()
            if not department or grade.course.department.strip().lower() != department.lower():
                return Response(
                    {'error': 'Department Heads can only approve grades for courses in their own department.'},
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
        return Response({'message': 'Grade approved'})


# ---------- TRANSCRIPT ----------
class TranscriptViewSet(BaseViewSet):
    queryset = Transcript.objects.all()
    serializer_class = TranscriptSerializer

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated:
            return Transcript.objects.none()
        if user.role == 'STUDENT':
            return Transcript.objects.filter(student=user)
        return Transcript.objects.all()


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
        if user.role == 'DEPARTMENT_HEAD':
            dept = (getattr(user, 'department', None) or '').strip()
            if not dept:
                return qs.none()
            return qs.filter(course__department__iexact=dept)
        if user.role in ('ADMIN', 'REGISTRAR', 'DEAN'):
            return qs
        return qs.none()

    def _deny_students(self):
        if self.request.user.role == 'STUDENT':
            return Response(
                {'error': 'Students cannot modify attendance records.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        return None

    def _check_course_ownership(self, course):
        user = self.request.user
        if not _can_manage_academic_course(user, course):
            return Response(
                {'error': 'You may only manage attendance records for courses you are authorized to manage.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        return None

    def create(self, request, *args, **kwargs):
        denied = self._deny_students()
        if denied:
            return denied
        course_id = request.data.get('course')
        if not course_id:
            return Response({'error': 'course is required.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            course = Course.objects.get(pk=course_id)
        except (Course.DoesNotExist, ValueError, TypeError):
            return Response({'error': 'Course not found.'}, status=status.HTTP_404_NOT_FOUND)
        denied = self._check_course_ownership(course)
        if denied:
            return denied
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        denied = self._deny_students()
        if denied:
            return denied
        instance = self.get_object()
        denied = self._check_course_ownership(instance.course)
        if denied:
            return denied
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        denied = self._deny_students()
        if denied:
            return denied
        instance = self.get_object()
        denied = self._check_course_ownership(instance.course)
        if denied:
            return denied
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        denied = self._deny_students()
        if denied:
            return denied
        instance = self.get_object()
        denied = self._check_course_ownership(instance.course)
        if denied:
            return denied
        return super().destroy(request, *args, **kwargs)


# ============================================================================
# LIVE ATTENDANCE CHECK-IN
# ============================================================================

ATTENDANCE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'


def _generate_attendance_code():
    return ''.join(secrets.choice(ATTENDANCE_CODE_ALPHABET) for _ in range(6))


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

        if not _can_manage_academic_course(request.user, course):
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

        if not _can_manage_academic_course(request.user, session.course):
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

    @action(detail=True, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def download(self, request, pk=None):
        resource = self.get_object()
        resource.downloads_count += 1
        resource.save()
        return Response({'downloads_count': resource.downloads_count})


# ---------- PAYMENT TRANSACTION ----------
class PaymentTransactionViewSet(BaseViewSet):
    queryset = PaymentTransaction.objects.all()
    serializer_class = PaymentTransactionSerializer

    def get_permissions(self):
        if self.action in ('verify', 'financial_adjustment'):
            return [CanVerifyPayment()]
        return super().get_permissions()

    @action(detail=True, methods=['post'])
    def verify(self, request, pk=None):
        receipt_number = request.data.get('receipt_number')
        if not receipt_number:
            return Response({'error': 'Receipt number is required'}, status=status.HTTP_400_BAD_REQUEST)

        receipt_number = str(receipt_number).strip()
        if not receipt_number:
            return Response({'error': 'Receipt number is required'}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            payment = PaymentTransaction.objects.select_for_update().get(pk=pk)

            if payment.amount <= 0:
                return Response(
                    {'error': 'Cannot verify payment with non-positive amount'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            if payment.status == 'VERIFIED':
                return Response(
                    {'error': 'Payment is already verified', 'receipt_number': payment.receipt_number},
                    status=status.HTTP_409_CONFLICT
                )

            student = User.objects.select_for_update().get(pk=payment.student_id)

            payment.status = 'VERIFIED'
            payment.verified_by = request.user.full_name
            payment.receipt_number = receipt_number
            payment.save(update_fields=['status', 'verified_by', 'receipt_number'])

            if payment.payment_type == 'TUITION':
                student.outstanding_fees = max(Decimal('0'), student.outstanding_fees - payment.amount)
            elif payment.payment_type == 'COST_SHARING':
                student.cost_sharing_balance = max(Decimal('0'), student.cost_sharing_balance - payment.amount)
            student.save(update_fields=['outstanding_fees', 'cost_sharing_balance'])

            AuditLog.objects.create(
                user=request.user,
                user_name=request.user.full_name,
                user_role=request.user.role,
                action='PAYMENT_VERIFIED',
                entity_type='PaymentTransaction',
                entity_id=str(payment.id),
                description=f'Payment verified for {student.full_name} ({payment.payment_type})',
            )

        return Response({'message': 'Payment verified', 'receipt_number': receipt_number})

    @action(detail=False, methods=['post'])
    def financial_adjustment(self, request):
        """
        Create and verify a financial adjustment payment in a single atomic transaction.
        Updates student's outstanding_fees and creates audit log.
        Expected payload:
        {
            "student_id": "<numeric_user_id>",
            "amount": <decimal>,
            "reference_number": "<unique_ref>",
            "receipt_number": "<receipt_num>",
            "description": "<audit_description>"
        }
        """
        student_id = request.data.get('student_id')
        amount = request.data.get('amount')
        reference_number = request.data.get('reference_number')
        receipt_number = request.data.get('receipt_number')
        description = request.data.get('description', 'Financial adjustment')

        if not all([student_id, amount, reference_number, receipt_number]):
            return Response(
                {'error': 'student_id, amount, reference_number, and receipt_number are required'},
                status=status.HTTP_400_BAD_REQUEST
            )

        reference_number = str(reference_number).strip()
        receipt_number = str(receipt_number).strip()
        if not reference_number or not receipt_number:
            return Response(
                {'error': 'reference_number and receipt_number must not be empty'},
                status=status.HTTP_400_BAD_REQUEST
            )

        try:
            amount = Decimal(str(amount))
        except (TypeError, ValueError, InvalidOperation):
            return Response({'error': 'Invalid amount'}, status=status.HTTP_400_BAD_REQUEST)

        if not amount.is_finite():
            return Response({'error': 'Amount must be a finite number'}, status=status.HTTP_400_BAD_REQUEST)

        if amount <= 0:
            return Response({'error': 'Amount must be positive'}, status=status.HTTP_400_BAD_REQUEST)

        if amount.as_tuple().exponent < -2:
            return Response(
                {'error': 'Amount exceeds supported decimal precision (2 decimal places)'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            with transaction.atomic():
                student = User.objects.select_for_update().get(pk=student_id, role='STUDENT')

                try:
                    with transaction.atomic():
                        payment = PaymentTransaction.objects.create(
                            student=student,
                            student_name=student.full_name,
                            amount=amount,
                            payment_method='MANUAL',
                            payment_type='FINANCIAL_ADJUSTMENT',
                            reference_number=reference_number,
                            status='VERIFIED',
                            receipt_number=receipt_number,
                            verified_by=request.user.full_name,
                        )
                except IntegrityError:
                    return Response(
                        {'error': 'Financial adjustment with this reference number already exists'},
                        status=status.HTTP_409_CONFLICT
                    )

                student.outstanding_fees = max(Decimal('0'), student.outstanding_fees - amount)
                student.save(update_fields=['outstanding_fees'])

                AuditLog.objects.create(
                    user=request.user,
                    user_name=request.user.full_name,
                    user_role=request.user.role,
                    action='FINANCIAL_ADJUSTMENT',
                    entity_type='PaymentTransaction',
                    entity_id=str(payment.id),
                    description=description,
                )

                return Response({
                    'message': 'Financial adjustment completed',
                    'payment': PaymentTransactionSerializer(payment).data
                })

        except User.DoesNotExist:
            return Response({'error': 'Student not found'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            return Response(
                {'error': f'Financial adjustment failed: {str(e)}'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )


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
    def get_queryset(self):
        user = self.request.user
        qs = ZoomClassSession.objects.all().order_by('-start_time')
        if not user.is_authenticated:
            return qs.none()
        if user.role in ('ADMIN', 'REGISTRAR', 'DEAN'):
            return qs

        if user.role == 'DEPARTMENT_HEAD':
            department = (user.department or '').strip()
            if not department:
                return qs.none()

            return qs.filter(
                course__department__iexact=department
            ).distinct()

        if user.role == 'INSTRUCTOR':
            return qs.filter(
                Q(instructor=user) | Q(course__instructor=user)
            ).distinct()
        if user.role == 'STUDENT':
            enrolled = Grade.objects.filter(student=user).values_list('course_id', flat=True)
            admitted = ZoomClassAdmission.objects.filter(
                student=user, status='ADMITTED'
            ).values_list('session_id', flat=True)
            return qs.filter(Q(course_id__in=enrolled) | Q(id__in=admitted)).distinct()
        return qs.none()
    serializer_class = ZoomClassSessionSerializer
    def perform_create(self, serializer):
        from rest_framework.exceptions import PermissionDenied

        user = self.request.user
        course = serializer.validated_data.get('course')

        if user.role == 'INSTRUCTOR':
            if not course:
                raise PermissionDenied(
                    'You must select a course to create a classroom.'
                )

            if course.instructor_id != user.id:
                raise PermissionDenied(
                    'You can only create classrooms for your own courses.'
                )

            serializer.save(
                instructor=user,
                instructor_name=user.full_name,
            )
            return

        if user.role == 'DEPARTMENT_HEAD':
            if not course:
                raise PermissionDenied(
                    'You must select a course to create a classroom.'
                )

            user_department = (user.department or '').strip()
            course_department = (course.department or '').strip()

            if (
                not user_department
                or not course_department
                or user_department.casefold() != course_department.casefold()
            ):
                raise PermissionDenied(
                    'You cannot create a classroom for another department.'
                )

            serializer.save(
                instructor=user,
                instructor_name=user.full_name,
            )
            return

        if user.role in ('ADMIN', 'REGISTRAR'):
            serializer.save()
            return

        raise PermissionDenied(
            'You are not authorized to create classroom sessions.'
        )
    MAX_PDF_SIZE = 20 * 1024 * 1024  # 20 MB
    MAX_RECORDING_SIZE = 250 * 1024 * 1024  # 250 MB

    def perform_update(self, serializer):
        from rest_framework.exceptions import PermissionDenied

        user = self.request.user
        course = serializer.validated_data.get(
            'course',
            serializer.instance.course,
        )

        if user.role == 'INSTRUCTOR':
            if not course or course.instructor_id != user.id:
                raise PermissionDenied(
                    'You can only assign classrooms to your own courses.'
                )

        elif user.role == 'DEPARTMENT_HEAD':
            user_department = (user.department or '').strip()
            course_department = (
                (course.department or '').strip() if course else ''
            )

            if (
                not user_department
                or not course_department
                or user_department.casefold() != course_department.casefold()
            ):
                raise PermissionDenied(
                    'You can only assign classrooms to courses in your department.'
                )

        elif user.role not in ('ADMIN', 'REGISTRAR'):
            raise PermissionDenied(
                'You are not authorized to update classroom sessions.'
            )

        serializer.save()
    def update(self, request, *args, **kwargs):
        session = self.get_object()
        if not self._can_manage_presentation(request.user, session):
            return Response(
                {'error': 'You are not allowed to edit this classroom.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        session = self.get_object()
        if not self._can_manage_presentation(request.user, session):
            return Response(
                {'error': 'You are not allowed to edit this classroom.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        session = self.get_object()
        if not self._can_manage_presentation(request.user, session):
            return Response(
                {'error': 'You are not allowed to delete this classroom.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        return super().destroy(request, *args, **kwargs)


    def _can_manage_presentation(self, user, session):
        role = getattr(user, 'role', None)

        if role in ('ADMIN', 'REGISTRAR'):
            return True

        if role == 'INSTRUCTOR':
            return (
                session.instructor_id == user.id
                or (
                    session.course is not None
                    and session.course.instructor_id == user.id
                )
            )

        if role == 'DEPARTMENT_HEAD':
            user_department = (user.department or '').strip()
            course_department = (
                (session.course.department or '').strip()
                if session.course_id else ''
            )

            return bool(
                user_department
                and course_department
                and user_department.casefold() == course_department.casefold()
            )

        return False
    def _check_presentation_permission(self, request, session):
        if not self._can_manage_presentation(request.user, session):
            return Response(
                {
                    'error': 'You are not allowed to manage the PDF for this class.'
                },
                status=status.HTTP_403_FORBIDDEN,
            )
        return None

    def _can_join_classroom(self, user, session):
        if self._can_manage_presentation(user, session):
            return True
        return (
            user.role == 'STUDENT'
            and ZoomClassAdmission.objects.filter(
                session=session,
                student=user,
                status='ADMITTED',
            ).exists()
        )

    def _classroom_participant(self, user, session):
        is_moderator = self._can_manage_presentation(user, session)
        name = (
            getattr(user, 'full_name', '')
            or user.get_full_name()
            or user.username
        )
        return {
            'id': str(user.pk),
            'name': name,
            'role': 'INSTRUCTOR' if is_moderator else 'STUDENT',
        }

    @action(
        detail=True,
        methods=['post'],
        permission_classes=[permissions.IsAuthenticated],
        url_path='attend',
    )
    def attend(self, request, pk=None):
        session = self.get_object()
        if not self._can_join_classroom(request.user, session):
            return Response(
                {'error': 'You are not authorized to join this classroom.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        if session.status not in ('UPCOMING', 'LIVE'):
            return Response(
                {'error': 'This classroom is not available.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        participant = self._classroom_participant(request.user, session)
        with transaction.atomic():
            session = ZoomClassSession.objects.select_for_update().get(pk=session.pk)
            if session.status not in ('UPCOMING', 'LIVE'):
                return Response(
                    {'error': 'This classroom is no longer available.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            attendees = list(session.active_attendees or [])
            attendee = next(
                (
                    item for item in attendees
                    if isinstance(item, dict)
                    and str(item.get('id')) == participant['id']
                ),
                None,
            )
            if attendee is None:
                attendee = {
                    **participant,
                    'joinedAt': timezone.localtime().strftime('%H:%M'),
                    'isMuted': True,
                    'isVideoOn': False,
                    'isHandRaised': False,
                }
                attendees.append(attendee)
            else:
                attendee.update(participant)

            session.active_attendees = attendees
            session.save(update_fields=['active_attendees', 'updated_at'])

        return Response({'active_attendees': attendees})

    @action(
        detail=True,
        methods=['post'],
        permission_classes=[permissions.IsAuthenticated],
        url_path='leave-class',
    )
    def leave_class(self, request, pk=None):
        session = self.get_object()
        if not self._can_join_classroom(request.user, session):
            return Response(
                {'error': 'You are not authorized to leave this classroom.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        participant_id = str(request.user.pk)
        with transaction.atomic():
            session = ZoomClassSession.objects.select_for_update().get(pk=session.pk)
            attendees = [
                attendee for attendee in (session.active_attendees or [])
                if not (
                    isinstance(attendee, dict)
                    and str(attendee.get('id')) == participant_id
                )
            ]
            session.active_attendees = attendees
            session.save(update_fields=['active_attendees', 'updated_at'])

        return Response({'active_attendees': attendees})

    @action(
        detail=True,
        methods=['post'],
        permission_classes=[permissions.IsAuthenticated],
        url_path='chat',
    )
    def classroom_chat(self, request, pk=None):
        session = self.get_object()
        if not self._can_join_classroom(request.user, session):
            return Response(
                {'error': 'You are not authorized to send messages in this classroom.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        message_text = request.data.get('message')
        if not isinstance(message_text, str) or not message_text.strip():
            return Response(
                {'error': 'A non-empty message is required.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        message_text = message_text.strip()
        if len(message_text) > 2000:
            return Response(
                {'error': 'Messages cannot exceed 2000 characters.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        participant = self._classroom_participant(request.user, session)
        message = {
            'id': str(uuid.uuid4()),
            'senderId': participant['id'],
            'senderName': participant['name'],
            'senderRole': participant['role'],
            'message': message_text,
            'timestamp': timezone.localtime().strftime('%H:%M'),
        }
        with transaction.atomic():
            session = ZoomClassSession.objects.select_for_update().get(pk=session.pk)
            messages = list(session.chat_messages or [])
            messages.append(message)
            session.chat_messages = messages
            session.save(update_fields=['chat_messages', 'updated_at'])

        return Response({'ok': True, 'message': message})

    @action(
        detail=True,
        methods=['post'],
        permission_classes=[permissions.IsAuthenticated],
        url_path='hand',
    )
    def set_classroom_hand(self, request, pk=None):
        session = self.get_object()
        if not self._can_join_classroom(request.user, session):
            return Response(
                {'error': 'You are not authorized to update your hand in this classroom.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        raised = request.data.get('raised')
        if not isinstance(raised, bool):
            return Response(
                {'error': 'raised must be a boolean.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        participant_id = str(request.user.pk)
        with transaction.atomic():
            session = ZoomClassSession.objects.select_for_update().get(pk=session.pk)
            attendees = list(session.active_attendees or [])
            attendee = next(
                (
                    item for item in attendees
                    if isinstance(item, dict)
                    and str(item.get('id')) == participant_id
                ),
                None,
            )
            if attendee is None:
                return Response(
                    {'error': 'Join the classroom before changing your raised hand.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            attendee['isHandRaised'] = raised
            session.active_attendees = attendees
            session.save(update_fields=['active_attendees', 'updated_at'])

        return Response({'isHandRaised': raised})

    @action(
        detail=True,
        methods=['post'],
        permission_classes=[permissions.IsAuthenticated],
        url_path='lower-hands',
    )
    def lower_classroom_hands(self, request, pk=None):
        session = self.get_object()
        if not self._can_manage_presentation(request.user, session):
            return Response(
                {'error': 'You are not allowed to lower hands in this classroom.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        with transaction.atomic():
            session = ZoomClassSession.objects.select_for_update().get(pk=session.pk)
            attendees = list(session.active_attendees or [])
            for attendee in attendees:
                if isinstance(attendee, dict):
                    attendee['isHandRaised'] = False
            session.active_attendees = attendees
            session.save(update_fields=['active_attendees', 'updated_at'])

        return Response({'active_attendees': attendees})

    @action(
        detail=True,
        methods=['post'],
        parser_classes=[MultiPartParser, FormParser],
        permission_classes=[permissions.IsAuthenticated],
        url_path='upload-presentation',
    )
    def upload_presentation(self, request, pk=None):
        session = self.get_object()

        denied = self._check_presentation_permission(request, session)
        if denied:
            return denied

        pdf_file = request.FILES.get('file')

        if not pdf_file:
            return Response(
                {'error': 'Please select a PDF file.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if pdf_file.size > self.MAX_PDF_SIZE:
            return Response(
                {'error': 'PDF file is too large. Maximum size is 20 MB.'},
                status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            )

        original_name = os.path.basename(
            (pdf_file.name or 'presentation.pdf').replace('\\', '/')
        )[:255]

        if not original_name.lower().endswith('.pdf'):
            return Response(
                {'error': 'Only PDF files are allowed.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Check the actual file signature, not only its extension or MIME type.
        try:
            signature = pdf_file.read(5)
            pdf_file.seek(0)
        except Exception:
            return Response(
                {'error': 'Could not read the uploaded file.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if signature != b'%PDF-':
            return Response(
                {'error': 'The selected file is not a valid PDF.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if pdf_file.content_type not in (
            'application/pdf',
            'application/octet-stream',
            None,
        ):
            return Response(
                {'error': 'Invalid PDF content type.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        old_public_id = session.presentation_pdf_public_id
        uploaded_public_id = None

        try:
            upload_result = cloudinary.uploader.upload(
                pdf_file,
                resource_type='raw',
                folder='smart-campus/classroom-pdfs',
                public_id=f'{uuid.uuid4().hex}.pdf',
                overwrite=False,
            )

            pdf_url = upload_result.get('secure_url')
            uploaded_public_id = upload_result.get('public_id')

            if not pdf_url or not uploaded_public_id:
                raise RuntimeError('Cloudinary did not return the PDF URL.')

            # Save the new PDF details in the database.
            with transaction.atomic():
                session.presentation_pdf_url = pdf_url
                session.presentation_pdf_name = original_name
                session.presentation_pdf_public_id = uploaded_public_id

                session.save(update_fields=[
                    'presentation_pdf_url',
                    'presentation_pdf_name',
                    'presentation_pdf_public_id',
                    'updated_at',
                ])

        except Exception:
            # If the database save fails, clean up the newly uploaded file.
            if uploaded_public_id:
                try:
                    cloudinary.uploader.destroy(
                        uploaded_public_id,
                        resource_type='raw',
                        invalidate=True,
                    )
                except Exception:
                    pass

            return Response(
                {'error': 'PDF upload failed. Please try again.'},
                status=status.HTTP_502_BAD_GATEWAY,
            )

        # The new PDF is saved. Now remove the previous Cloudinary file.
        if old_public_id and old_public_id != uploaded_public_id:
            try:
                cloudinary.uploader.destroy(
                    old_public_id,
                    resource_type='raw',
                    invalidate=True,
                )
            except Exception:
                pass

        return Response({
            'message': 'Class presentation uploaded successfully.',
            'presentation_pdf_url': session.presentation_pdf_url,
            'presentation_pdf_name': session.presentation_pdf_name,
            'session': self.get_serializer(session).data,
        }, status=status.HTTP_200_OK)
    @action(
        detail=True,
        methods=['post'],
        parser_classes=[MultiPartParser, FormParser],
        permission_classes=[permissions.IsAuthenticated],
        url_path='upload-recording',
    )
    def upload_recording(self, request, pk=None):
        session = self.get_object()

        if not self._can_manage_presentation(request.user, session):
            return Response(
                {'error': 'You are not allowed to upload a recording for this class.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        recording_file = request.FILES.get('file')

        if not recording_file:
            return Response(
                {'error': 'Please select a classroom recording.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if recording_file.size <= 0:
            return Response(
                {'error': 'The recording file is empty.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if recording_file.size > self.MAX_RECORDING_SIZE:
            return Response(
                {'error': 'Recording is too large. Maximum size is 250 MB.'},
                status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            )

        original_name = os.path.basename(
            (recording_file.name or 'classroom-recording.webm').replace('\\', '/')
        )[:255]

        if not original_name.lower().endswith('.webm'):
            return Response(
                {'error': 'Only WebM classroom recordings are supported.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            signature = recording_file.read(4)
            recording_file.seek(0)
        except Exception:
            return Response(
                {'error': 'Could not read the recording file.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if signature != b'\x1a\x45\xdf\xa3':
            return Response(
                {'error': 'The uploaded file is not a valid WebM recording.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        recording_duration = (
            request.data.get('recording_duration') or ''
        ).strip()[:20]

        uploaded_public_id = None

        try:
            upload_result = cloudinary.uploader.upload(
                recording_file,
                resource_type='video',
                folder='smart-campus/classroom-recordings',
                public_id=uuid.uuid4().hex,
                overwrite=False,
            )

            recording_url = upload_result.get('secure_url')
            uploaded_public_id = upload_result.get('public_id')

            if not recording_url or not uploaded_public_id:
                raise RuntimeError(
                    'Cloudinary did not return the recording URL.'
                )

            with transaction.atomic():
                session.recording_url = recording_url
                session.recording_duration = recording_duration

                session.save(update_fields=[
                    'recording_url',
                    'recording_duration',
                    'updated_at',
                ])

        except Exception as e:
            print(
                f'[CLASSROOM RECORDING] Upload failed: '
                f'{type(e).__name__}: {e}'
            )

            if uploaded_public_id:
                try:
                    cloudinary.uploader.destroy(
                        uploaded_public_id,
                        resource_type='video',
                        invalidate=True,
                    )
                except Exception:
                    pass

            return Response(
                {'error': 'Recording upload failed. Please try again.'},
                status=status.HTTP_502_BAD_GATEWAY,
            )

        return Response({
            'message': 'Classroom recording uploaded successfully.',
            'recording_url': session.recording_url,
            'recording_duration': session.recording_duration,
            'session': self.get_serializer(session).data,
        }, status=status.HTTP_200_OK)
    @action(
        detail=True,
        methods=['post'],
        permission_classes=[permissions.IsAuthenticated],
        url_path='clear-presentation',
    )
    def clear_presentation(self, request, pk=None):
        session = self.get_object()

        denied = self._check_presentation_permission(request, session)
        if denied:
            return denied

        old_public_id = session.presentation_pdf_public_id

        # Remove the PDF reference from the database first.
        session.presentation_pdf_url = None
        session.presentation_pdf_name = None
        session.presentation_pdf_public_id = None

        session.save(update_fields=[
            'presentation_pdf_url',
            'presentation_pdf_name',
            'presentation_pdf_public_id',
            'updated_at',
        ])

        # Then remove the stored Cloudinary file.
        if old_public_id:
            try:
                cloudinary.uploader.destroy(
                    old_public_id,
                    resource_type='raw',
                    invalidate=True,
                )
            except Exception:
                pass

        return Response({
            'message': 'Class presentation removed successfully.',
            'session': self.get_serializer(session).data,
        })
    @action(
        detail=True,
        methods=['post'],
        permission_classes=[permissions.IsAuthenticated],
    )
    def start(self, request, pk=None):
        session = self.get_object()

        if not self._can_manage_presentation(request.user, session):
            return Response(
                {'error': 'You are not allowed to start this classroom session.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        if session.status == 'LIVE':
            return Response(self.get_serializer(session).data)

        if session.status != 'UPCOMING':
            return Response(
                {'error': 'Only upcoming classroom sessions can be started.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        session.status = 'LIVE'
        session.save(update_fields=['status', 'updated_at'])

        return Response(self.get_serializer(session).data)

    @action(
        detail=True,
        methods=['post'],
        permission_classes=[permissions.IsAuthenticated],
    )
    def end(self, request, pk=None):
        session = self.get_object()

        if not self._can_manage_presentation(request.user, session):
            return Response(
                {'error': 'You are not allowed to end this classroom session.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        if session.status == 'COMPLETED':
            return Response(self.get_serializer(session).data)

        if session.status not in ('UPCOMING', 'LIVE'):
            return Response(
                {
                    'error': (
                        'Only an upcoming or live classroom session can be '
                        f'ended. Current status: {session.status}'
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        session.status = 'COMPLETED'
        session.save(update_fields=['status', 'updated_at'])

        return Response(self.get_serializer(session).data)

    # ---------- JAAS SECURE MEETING TOKEN ----------
    @action(
        detail=True,
        methods=['post'],
        permission_classes=[permissions.IsAuthenticated],
        url_path='jaas-token',
    )
    def jaas_token(self, request, pk=None):
        import hashlib
        import hmac
        import jwt

        session = self.get_object()
        user = request.user

        # Only authorized classroom managers or admitted students may join.
        is_moderator = self._can_manage_presentation(user, session)

        if user.role == 'STUDENT':
            admission = ZoomClassAdmission.objects.filter(
                session=session,
                student=user,
                status='ADMITTED',
            ).first()

            if not admission:
                return Response(
                    {'error': 'You must be admitted before joining this classroom.'},
                    status=status.HTTP_403_FORBIDDEN,
                )
        elif not is_moderator:
            return Response(
                {'error': 'You are not authorized to join this classroom.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        if session.status not in ('UPCOMING', 'LIVE'):
            return Response(
                {'error': 'This classroom is not available.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            app_id = settings.JAAS_APP_ID
            api_key_id = settings.JAAS_API_KEY_ID
            print("[JAAS DEBUG] SETTINGS KEY ID:", api_key_id)
            ttl = int(settings.JAAS_TOKEN_TTL_SECONDS)

            # Stable, private room name derived from the Django secret.
            room_digest = hmac.new(
                settings.SECRET_KEY.encode('utf-8'),
                f'jaas-room:{session.pk}'.encode('utf-8'),
                hashlib.sha256,
            ).hexdigest()[:32]

            room_name = f'mau-class-{session.pk}-{room_digest}'

            with open(
                settings.JAAS_PRIVATE_KEY_PATH,
                'r',
                encoding='utf-8',
            ) as key_file:
                private_key = key_file.read()

            now = timezone.now()
            expires_at = now + timedelta(seconds=ttl)


            payload = {
                'aud': 'jitsi',
                'iss': 'chat',
                'sub': app_id,
                'room': room_name,
                'iat': int(now.timestamp()),
                'nbf': int(now.timestamp()) - 5,
                'exp': int(expires_at.timestamp()),
                'context': {
                    'user': {
                        'id': str(user.pk),
                        'name': (
                            getattr(user, 'full_name', '')
                            or user.get_full_name()
                            or user.username
                        ),
                        'email': user.email or '',
                        'avatar': getattr(user, 'avatar_url', '') or '',
                        'moderator': 'true' if is_moderator else 'false',
                    },
                    'features': {},
                },
            }

            meeting_token = jwt.encode(
                payload,
                private_key,
                algorithm='RS256',
                headers={
                    'kid': api_key_id,
                    'typ': 'JWT',
                },
            )

            print(
                "[JAAS DEBUG] GENERATED JWT KID:",
                jwt.get_unverified_header(meeting_token).get("kid")
            )

            return Response({
                'app_id': app_id,
                'room_name': room_name,
                'jwt': meeting_token,
                'expires_at': expires_at.isoformat(),
                'moderator': is_moderator,
            })

        except Exception as e:
            print("[JAAS DEBUG] TOKEN GENERATION ERROR:", repr(e))
            return Response(
                {'error': 'Unable to generate the classroom meeting token.'},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

    # ---------- WAITING ROOM / STUDENT ADMISSION ----------

    @action(
        detail=True,
        methods=['post'],
        permission_classes=[permissions.IsAuthenticated],
        url_path='request-join',
    )
    def request_join(self, request, pk=None):
        if request.user.role != 'STUDENT':
            return Response(
                {'error': 'Only students can request classroom admission.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        session = self.get_object()

        if session.status not in ('UPCOMING', 'LIVE'):
            return Response(
                {'error': 'This classroom is not accepting admission requests.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not session.course_id:
            return Response(
                {'error': 'This classroom is not linked to a course.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Follow the project's existing Grade-based enrollment convention.
        if not Grade.objects.filter(
            student=request.user,
            course_id=session.course_id,
        ).exists():
            return Response(
                {'error': 'You are not registered for this course.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        with transaction.atomic():
            # Serialize admission requests for this session.
            locked_session = (
                ZoomClassSession.objects
                .select_for_update()
                .get(pk=session.pk)
            )

            if locked_session.status not in ('UPCOMING', 'LIVE'):
                return Response(
                    {'error': 'This classroom is no longer accepting requests.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            admission, created = ZoomClassAdmission.objects.get_or_create(
                session=locked_session,
                student=request.user,
                defaults={'status': 'WAITING'},
            )

            # Allow a previously rejected student to request again.
            if admission.status == 'REJECTED':
                admission.status = 'WAITING'
                admission.decided_at = None
                admission.decided_by = None
                admission.save(update_fields=[
                    'status',
                    'decided_at',
                    'decided_by',
                ])

        return Response(
            {
'message': (
    'Admission request submitted.'
    if created
    else (
        'Your admission request is waiting.'
        if admission.status == 'WAITING'
        else 'Your admission status is already available.'
    )
),
                'admission': ZoomClassAdmissionSerializer(admission).data,
            },
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

    @action(
        detail=True,
        methods=['get'],
        permission_classes=[permissions.IsAuthenticated],
        url_path='my-admission',
    )
    def my_admission(self, request, pk=None):
        if request.user.role != 'STUDENT':
            return Response(
                {'error': 'Only students can check their admission status.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        session = self.get_object()

        admission = ZoomClassAdmission.objects.filter(
            session=session,
            student=request.user,
        ).first()

        if admission is None:
            return Response(
                {'status': 'NOT_REQUESTED'},
                status=status.HTTP_200_OK,
            )

        return Response(
            ZoomClassAdmissionSerializer(admission).data,
            status=status.HTTP_200_OK,
        )

    @action(
        detail=True,
        methods=['get'],
        permission_classes=[permissions.IsAuthenticated],
        url_path='waiting-room',
    )
    def waiting_room(self, request, pk=None):
        session = self.get_object()

        if not self._can_manage_presentation(request.user, session):
            return Response(
                {'error': 'You are not allowed to manage this classroom.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        admissions = (
            ZoomClassAdmission.objects
            .filter(session=session, status='WAITING')
            .select_related('student', 'session')
            .order_by('requested_at')
        )

        return Response(
            ZoomClassAdmissionSerializer(admissions, many=True).data
        )

    @action(
        detail=True,
        methods=['post'],
        permission_classes=[permissions.IsAuthenticated],
        url_path='admit',
    )
    def admit_student(self, request, pk=None):
        session = self.get_object()

        if not self._can_manage_presentation(request.user, session):
            return Response(
                {'error': 'You are not allowed to manage this classroom.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        admission_id = request.data.get('admission_id')

        if not admission_id:
            return Response(
                {'error': 'admission_id is required.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        with transaction.atomic():
            session = (
                ZoomClassSession.objects
                .select_for_update()
                .get(pk=session.pk)
            )

            if session.status not in ('UPCOMING', 'LIVE'):
                return Response(
                    {'error': 'Admission decisions are not allowed for this classroom.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            admission = (
                ZoomClassAdmission.objects
                .select_for_update()
                .filter(
                    pk=admission_id,
                    session=session,
                )
                .first()
            )

            if admission is None:
                return Response(
                    {'error': 'Admission request not found.'},
                    status=status.HTTP_404_NOT_FOUND,
                )

            if admission.status != 'WAITING':
                return Response(
                    {'error': 'This admission request has already been decided.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            admission.status = 'ADMITTED'
            admission.decided_at = timezone.now()
            admission.decided_by = request.user
            admission.save(update_fields=[
                'status',
                'decided_at',
                'decided_by',
            ])

        return Response({
            'message': 'Student admitted successfully.',
            'admission': ZoomClassAdmissionSerializer(admission).data,
        })

    @action(
        detail=True,
        methods=['post'],
        permission_classes=[permissions.IsAuthenticated],
        url_path='reject',
    )
    def reject_student(self, request, pk=None):
        session = self.get_object()

        if not self._can_manage_presentation(request.user, session):
            return Response(
                {'error': 'You are not allowed to manage this classroom.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        admission_id = request.data.get('admission_id')

        if not admission_id:
            return Response(
                {'error': 'admission_id is required.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        with transaction.atomic():
            session = (
                ZoomClassSession.objects
                .select_for_update()
                .get(pk=session.pk)
            )

            if session.status not in ('UPCOMING', 'LIVE'):
                return Response(
                    {'error': 'Admission decisions are not allowed for this classroom.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            admission = (
                ZoomClassAdmission.objects
                .select_for_update()
                .filter(
                    pk=admission_id,
                    session=session,
                )
                .first()
            )

            if admission is None:
                return Response(
                    {'error': 'Admission request not found.'},
                    status=status.HTTP_404_NOT_FOUND,
                )

            if admission.status != 'WAITING':
                return Response(
                    {'error': 'This admission request has already been decided.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            admission.status = 'REJECTED'
            admission.decided_at = timezone.now()
            admission.decided_by = request.user
            admission.save(update_fields=[
                'status',
                'decided_at',
                'decided_by',
            ])

        return Response({
            'message': 'Student admission request rejected.',
            'admission': ZoomClassAdmissionSerializer(admission).data,
        })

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
        if not user.is_authenticated:
            return ExamMonitoringEvent.objects.none()
        if user.role == 'STUDENT':
            return ExamMonitoringEvent.objects.filter(attempt__student=user)
        if user.role == 'INSTRUCTOR':
            return ExamMonitoringEvent.objects.filter(attempt__exam__course__instructor=user)
        if user.role == 'DEPARTMENT_HEAD':
            dept = (getattr(user, 'department', None) or '').strip()
            if not dept:
                return ExamMonitoringEvent.objects.none()
            return ExamMonitoringEvent.objects.filter(attempt__exam__course__department__iexact=dept)
        if user.role in ('ADMIN', 'REGISTRAR', 'DEAN'):
            return ExamMonitoringEvent.objects.all()
        return ExamMonitoringEvent.objects.none()

    def _event_course(self, attempt):
        if not attempt or not getattr(attempt, 'exam', None):
            return None
        return attempt.exam.course

    def _can_manage_event(self, user, attempt):
        course = self._event_course(attempt)
        if course is None:
            return False
        return _can_manage_academic_course(user, course)

    def perform_create(self, serializer):
        attempt = serializer.validated_data.get('attempt')
        if not attempt:
            raise drf_serializers.ValidationError({"attempt": "Attempt ID is required."})
        user = self.request.user
        if user.role == 'STUDENT':
            if attempt.student != user:
                raise PermissionDenied("You can only log events for your own exam attempts.")
        elif user.role in ('INSTRUCTOR', 'DEPARTMENT_HEAD', 'ADMIN', 'REGISTRAR', 'DEAN'):
            if not self._can_manage_event(user, attempt):
                raise PermissionDenied(
                    "You can only log events for exams in courses you are authorized to manage."
                )
        else:
            raise PermissionDenied("You are not authorized to create monitoring events.")
        serializer.save()

    def update(self, request, *args, **kwargs):
        return Response({'error': 'Monitoring events are immutable.'}, status=status.HTTP_403_FORBIDDEN)

    def partial_update(self, request, *args, **kwargs):
        return Response({'error': 'Monitoring events are immutable.'}, status=status.HTTP_403_FORBIDDEN)

    def destroy(self, request, *args, **kwargs):
        return Response({'error': 'Monitoring events cannot be deleted.'}, status=status.HTTP_403_FORBIDDEN)

    @action(detail=True, methods=['patch'], permission_classes=[permissions.IsAuthenticated])
    def review(self, request, pk=None):
        event = self.get_object()

        user = request.user
        if user.role == 'STUDENT':
            return Response({'error': 'Only instructors can review events.'}, status=status.HTTP_403_FORBIDDEN)

        attempt = event.attempt
        if user.role in ('INSTRUCTOR', 'DEPARTMENT_HEAD') and not self._can_manage_event(user, attempt):
            return Response(
                {'error': 'You can only review events for exams in courses you are authorized to manage.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        if user.role not in ('INSTRUCTOR', 'DEPARTMENT_HEAD', 'ADMIN', 'REGISTRAR', 'DEAN'):
            return Response({'error': 'You are not authorized to review monitoring events.'}, status=status.HTTP_403_FORBIDDEN)

        review_status = request.data.get('review_status', None)
        if review_status is not None:
            valid_statuses = dict(ExamMonitoringEvent._meta.get_field('review_status').choices).keys()
            if review_status not in valid_statuses:
                raise drf_serializers.ValidationError({
                    'review_status': f'Invalid review status. Must be one of: {", ".join(valid_statuses)}.'
                })
            event.review_status = review_status

        is_resolved = request.data.get('is_resolved', None)
        if is_resolved is not None:
            if not isinstance(is_resolved, bool):
                raise drf_serializers.ValidationError({
                    'is_resolved': 'is_resolved must be a boolean value (true or false).'
                })
            event.is_resolved = is_resolved

        instructor_notes = request.data.get('instructor_notes', None)
        if instructor_notes is not None:
            if not isinstance(instructor_notes, str):
                raise drf_serializers.ValidationError({
                    'instructor_notes': 'instructor_notes must be a string.'
                })
            if len(instructor_notes) > 2000:
                raise drf_serializers.ValidationError({
                    'instructor_notes': 'instructor_notes cannot exceed 2000 characters.'
                })
            event.instructor_notes = instructor_notes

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
        qs = ExamMonitoringSetting.objects.all()
        if not user.is_authenticated:
            return qs.none()
        if user.role == 'STUDENT':
            return qs.none()
        if user.role == 'INSTRUCTOR':
            return qs.filter(exam__course__instructor=user)
        if user.role == 'DEPARTMENT_HEAD':
            dept = (getattr(user, 'department', None) or '').strip()
            if not dept:
                return qs.none()
            return qs.filter(exam__course__department__iexact=dept)
        if user.role in ('ADMIN', 'REGISTRAR', 'DEAN'):
            return qs
        return qs.none()

    def _setting_exam(self, setting=None):
        if setting is not None:
            return setting.exam
        exam_id = self.request.data.get('exam')
        if not exam_id:
            return None
        try:
            return Exam.objects.get(pk=exam_id)
        except (Exam.DoesNotExist, ValueError, TypeError):
            return None

    def _can_manage_setting(self, user, setting):
        exam = self._setting_exam(setting)
        if exam is None:
            return False
        return _can_manage_academic_course(user, exam.course)

    def _deny_students(self):
        if self.request.user.role == 'STUDENT':
            return Response(
                {'error': 'Students cannot access monitoring settings.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        return None

    def _deny_unauthorized(self, setting):
        user = self.request.user
        if user.role in ('ADMIN', 'REGISTRAR', 'DEAN'):
            return None
        if user.role in ('INSTRUCTOR', 'DEPARTMENT_HEAD') and self._can_manage_setting(user, setting):
            return None
        return Response(
            {'error': 'You may only manage monitoring settings for exams in courses you are authorized to manage.'},
            status=status.HTTP_403_FORBIDDEN,
        )

    def create(self, request, *args, **kwargs):
        denied = self._deny_students()
        if denied:
            return denied
        exam = self._setting_exam()
        if exam is None:
            return Response({'error': 'exam is required.'}, status=status.HTTP_400_BAD_REQUEST)
        denied = self._deny_unauthorized(None)
        if denied:
            return denied
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        denied = self._deny_students()
        if denied:
            return denied
        instance = self.get_object()
        denied = self._deny_unauthorized(instance)
        if denied:
            return denied
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        denied = self._deny_students()
        if denied:
            return denied
        instance = self.get_object()
        denied = self._deny_unauthorized(instance)
        if denied:
            return denied
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        denied = self._deny_students()
        if denied:
            return denied
        instance = self.get_object()
        denied = self._deny_unauthorized(instance)
        if denied:
            return denied
        return super().destroy(request, *args, **kwargs)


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

class MaterialInventoryItemViewSet(BaseViewSet):
    queryset = MaterialInventoryItem.objects.all().order_by('-id')
    serializer_class = MaterialInventoryItemSerializer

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

    @action(detail=True, methods=['post'], url_path='adjust-stock')
    def adjust_stock(self, request, pk=None):
        item = self.get_object()
        try:
            delta = int(request.data.get('delta', 0))
        except (TypeError, ValueError):
            return Response({'error': 'delta must be an integer.'}, status=status.HTTP_400_BAD_REQUEST)
        if delta == 0:
            return Response({'error': 'delta cannot be zero.'}, status=status.HTTP_400_BAD_REQUEST)

        reason = (request.data.get('reason') or 'Manual adjustment')[:255]
        performed_by = request.data.get('performed_by') or request.user.full_name

        new_qty = max(0, (item.quantityInStock or 0) + delta)
        item.quantityInStock = new_qty
        item.totalValueETB = new_qty * (item.unitCostETB or 0)

        if new_qty == 0:
            item.status = 'OUT_OF_STOCK'
        elif new_qty <= (item.minThreshold or 0):
            item.status = 'LOW_STOCK'
        else:
            item.status = 'IN_STOCK'
        item.save()

        try:
            prev = (
                StockBinCardEntry.objects
                .filter(itemId=item.id)
                .order_by('-timestamp')
                .first()
            )
            prev_balance = prev.balanceStock if prev else (new_qty - delta)

            StockBinCardEntry.objects.create(
                itemId=item.id,
                itemCode=item.itemCode,
                itemName=item.name,
                voucherType='AUDIT_ADJUSTMENT',
                voucherNumber=f"ADJ-{int(timezone.now().timestamp())}",
                warehouseLocation=item.warehouseLocation,
                quantityIn=max(0, delta),
                quantityOut=max(0, -delta),
                balanceStock=prev_balance + delta,
                performedBy=performed_by,
                remarks=reason,
            )
            print("✅ [adjust_stock] Successfully created Bin Card Entry!")
        except Exception as e:
            import traceback
            traceback.print_exc()
            print(f"❌ [adjust_stock] bin-card log failed: {e}")

        return Response(self.get_serializer(item).data)


class MaterialRequisitionViewSet(BaseViewSet):
    """
    Model 20 / 22 requisitions.

    When a requisition moves from PENDING_APPROVAL to APPROVED (or straight to
    DISPATCHED), stock is deducted from the catalog and an OUT entry is written
    to the Stock Bin Card. Stock is deducted only ONCE per requisition.
    If any requested item has insufficient stock, nothing is changed and a
    clear validation error is returned.
    """
    queryset = MaterialRequisition.objects.all().order_by('-id')
    serializer_class = MaterialRequisitionSerializer

    @staticmethod
    def _find_inventory(raw_item_id):
        """Safely look up an inventory item; old/demo ids may not be numeric."""
        try:
            return MaterialInventoryItem.objects.select_for_update().filter(id=raw_item_id).first()
        except (ValueError, TypeError):
            return None

    @transaction.atomic
    def perform_update(self, serializer):
        # Status BEFORE this update
        old_status = serializer.instance.status

        # Save the update (e.g. status -> APPROVED)
        requisition = serializer.save()

        issuing_now = (
            requisition.status in ("APPROVED", "DISPATCHED")
            and old_status not in ("APPROVED", "DISPATCHED")
        )
        if not issuing_now:
            return

        # Official Model 22 issue-note number
        if hasattr(requisition, 'dispatchVoucherNumber') and not requisition.dispatchVoucherNumber:
            requisition.dispatchVoucherNumber = f"M22-{timezone.now().year}-{requisition.id:04d}"
            requisition.save(update_fields=['dispatchVoucherNumber'])

        voucher_number = (
            getattr(requisition, 'dispatchVoucherNumber', None)
            or f"M22-{timezone.now().year}-{requisition.id:04d}"
        )
        approver = (
            getattr(requisition, 'approvedBy', None)
            or getattr(self.request.user, 'full_name', None)
            or "Store Manager"
        )

        lines = list(requisition.items.all())

        # 1) Validate ALL lines first so we never half-issue a requisition
        shortages = []
        resolved = []
        for line in lines:
            inv = self._find_inventory(line.itemId)
            if inv is None:
                # Item not found in catalog: skip stock movement for this line
                continue
            if (inv.quantityInStock or 0) < line.quantityRequested:
                shortages.append(
                    f"{inv.itemCode} - {inv.name}: only {inv.quantityInStock} in stock, "
                    f"{line.quantityRequested} requested"
                )
            resolved.append((line, inv))

        if shortages:
            # Raising inside @transaction.atomic rolls back the status change too
            raise DRFValidationError({
                'error': 'Insufficient stock to issue this requisition.',
                'details': shortages,
            })

        # 2) Deduct stock + write OUT bin-card entries
        for line, inv in resolved:
            qty = line.quantityRequested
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
                balanceStock=inv.quantityInStock,
                performedBy=approver,
                remarks=f"Issued via Model 22 to {requisition.requesterName}",
            )


class FixedAssetItemViewSet(BaseViewSet):
    queryset = FixedAssetItem.objects.all().order_by('-id')
    serializer_class = FixedAssetItemSerializer


class GoodsReceivingRecordViewSet(BaseViewSet):
    queryset = GoodsReceivingRecord.objects.all().order_by('-id')
    serializer_class = GoodsReceivingRecordSerializer


class UniversityVendorViewSet(BaseViewSet):
    queryset = UniversityVendor.objects.all().order_by('-id')
    serializer_class = UniversityVendorSerializer


class PurchaseOrderViewSet(BaseViewSet):
    queryset = PurchaseOrder.objects.all().order_by('-id')
    serializer_class = PurchaseOrderSerializer


class AssetDisposalRecordViewSet(BaseViewSet):
    queryset = AssetDisposalRecord.objects.all().order_by('-id')
    serializer_class = AssetDisposalRecordSerializer


class HazardousMaterialRecordViewSet(BaseViewSet):
    queryset = HazardousMaterialRecord.objects.all().order_by('-id')
    serializer_class = HazardousMaterialRecordSerializer


class StockBinCardEntryViewSet(BaseViewSet):
    queryset = StockBinCardEntry.objects.all().order_by('-timestamp')
    serializer_class = StockBinCardEntrySerializer


class DepartmentStoreBudgetViewSet(BaseViewSet):
    queryset = DepartmentStoreBudget.objects.all().order_by('-id')
    serializer_class = DepartmentStoreBudgetSerializer


class DonationGrantAssetViewSet(BaseViewSet):
    queryset = DonationGrantAsset.objects.all().order_by('-id')
    serializer_class = DonationGrantAssetSerializer


class InterStoreTransferRecordViewSet(BaseViewSet):
    queryset = InterStoreTransferRecord.objects.all().order_by('-id')
    serializer_class = InterStoreTransferRecordSerializer

    @transaction.atomic
    def perform_create(self, serializer):
        transfer = serializer.save()

        # Loop through the items being transferred
        for item in transfer.items.all():
            inv = MaterialInventoryItem.objects.filter(id=item.itemId).first()
            if inv:
                # 1. Log the OUT transaction (Source Warehouse)
                StockBinCardEntry.objects.create(
                    itemId=str(inv.id),
                    itemCode=inv.itemCode,
                    itemName=inv.name,
                    voucherType='MODEL_21_TRANSFER_OUT',
                    voucherNumber=transfer.transferNumber,
                    warehouseLocation=transfer.sourceWarehouse,
                    quantityIn=0,
                    quantityOut=item.quantity,
                    balanceStock=inv.quantityInStock,  # Global stock stays the same
                    performedBy=transfer.initiatedBy,
                    remarks=f"Transferred to {transfer.destinationWarehouse}",
                )

                # 2. Log the IN transaction (Destination Warehouse)
                StockBinCardEntry.objects.create(
                    itemId=str(inv.id),
                    itemCode=inv.itemCode,
                    itemName=inv.name,
                    voucherType='MODEL_21_TRANSFER_IN',
                    voucherNumber=transfer.transferNumber,
                    warehouseLocation=transfer.destinationWarehouse,
                    quantityIn=item.quantity,
                    quantityOut=0,
                    balanceStock=inv.quantityInStock,
                    performedBy=transfer.initiatedBy,
                    remarks=f"Transferred from {transfer.sourceWarehouse}",
                )


class PropertyReturnRecordViewSet(BaseViewSet):
    queryset = PropertyReturnRecord.objects.all().order_by('-id')
    serializer_class = PropertyReturnRecordSerializer

    @transaction.atomic
    def perform_create(self, serializer):
        record = serializer.save()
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
                if item.quantity <= 0:
                    raise DRFValidationError({'items': f"Quantity must be above 0 in row {index}."})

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
                    balanceStock=inv.quantityInStock,
                    performedBy=record.receivedBy,
                    remarks=f"Returned by {record.returnerName}",
                )



class CampusGatePassRecordViewSet(BaseViewSet):
    queryset = CampusGatePassRecord.objects.all().order_by('-id')
    serializer_class = CampusGatePassRecordSerializer


class MaintenanceWorkOrderViewSet(BaseViewSet):
    queryset = MaintenanceWorkOrder.objects.all().order_by('-id')
    serializer_class = MaintenanceWorkOrderSerializer



class PhysicalAuditEntryViewSet(BaseViewSet):
    queryset = PhysicalAuditEntry.objects.all().order_by('-id')
    serializer_class = PhysicalAuditEntrySerializer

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
    def generate_audit(self, request):
        # Loop through all inventory and create a pending audit entry for each
        items = MaterialInventoryItem.objects.all()
        created_count = 0
        for item in items:
            # Only create if there isn't already a pending audit for this item
            if not PhysicalAuditEntry.objects.filter(itemId=str(item.id), reconciliationStatus="PENDING_REVIEW").exists():
                PhysicalAuditEntry.objects.create(
                    itemId=str(item.id),
                    itemCode=item.itemCode,
                    itemName=item.name,
                    warehouse=item.warehouseLocation,
                    systemStock=item.quantityInStock,
                    physicalCount=item.quantityInStock, # Default to system stock for now
                    variance=0,
                    unitCostETB=item.unitCostETB,
                    varianceValueETB=0,
                    auditorName=request.user.full_name or "Store Manager",
                    reconciliationStatus="PENDING_REVIEW"
                )
                created_count += 1
        return Response({'message': f'{created_count} audit entries generated.'})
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


# ---------- NOTIFICATION READ ----------
class NotificationReadViewSet(BaseViewSet):
    serializer_class = NotificationReadSerializer

    def get_queryset(self):
        return NotificationRead.objects.filter(user=self.request.user)

    @action(detail=False, methods=['post'], permission_classes=[permissions.IsAuthenticated])
    def mark_read(self, request):
        notification_ids = request.data.get('notification_ids', [])
        if not notification_ids:
            return Response({'error': 'notification_ids required'}, status=status.HTTP_400_BAD_REQUEST)

        created = 0
        for nid in notification_ids:
            obj, was_created = NotificationRead.objects.get_or_create(
                user=request.user,
                notification_id=nid
            )
            if was_created:
                created += 1

        return Response({'marked_read': created, 'total': len(notification_ids)})

    @action(detail=False, methods=['get'], permission_classes=[permissions.IsAuthenticated])
    def unread_count(self, request):
        # This is a placeholder - actual unread count depends on derived notifications
        # For now, return total notifications minus read ones
        # In a real implementation, you'd derive notifications and subtract read ones
        read_ids = set(NotificationRead.objects.filter(user=request.user).values_list('notification_id', flat=True))
        return Response({'read_count': len(read_ids)})
