import base64
import mimetypes
import os
from django.conf import settings
from rest_framework import serializers
from django.contrib.auth.password_validation import validate_password
from django.db import transaction
from django.utils import timezone
from rest_framework.reverse import reverse
from .models import *

STUDENT_PROGRAM_OPTIONS = ('Regular', 'Extension', 'Distance', 'Remedial')
STAFF_REGISTRATION_ROLES = (
    'INSTRUCTOR',
    'REGISTRAR',
    'DEPARTMENT_HEAD',
    'FINANCE_OFFICER',
    'AUDITOR',
    'LIBRARY_STAFF',
    'MATERIAL_MANAGER',
)


# ---------- USER ----------
class UserSerializer(serializers.ModelSerializer):
    password = serializers.CharField(
        write_only=True,
        required=False,
        allow_blank=True,
    )

    class Meta:
        model = User
        fields = [
            'id', 'username', 'full_name', 'email', 'role', 'is_active',
            'is_active_registrar',
            'avatar_url', 'phone_number', 'student_id', 'academic_year',
            'semester', 'semester_registration_locked', 'locked_academic_year',
            'locked_semester', 'program', 'gpa', 'cgpa', 'outstanding_fees',
            'cost_sharing_balance', 'instructor_id', 'department',
            'specialization', 'office_hours', 'staff_id', 'library_section',
            'officer_id', 'bio',
            'password',
        ]
        read_only_fields = [
            'id', 'semester_registration_locked', 'locked_academic_year',
            'locked_semester', 'is_active_registrar',
        ]
        extra_kwargs = {
            'avatar_url': {'required': False, 'allow_blank': True, 'allow_null': True},
        }

    def validate(self, attrs):
        request = self.context.get('request')
        if (
            attrs.get('role') == 'IT_ADMIN'
            and getattr(getattr(request, 'user', None), 'role', None) != 'IT_ADMIN'
        ):
            raise serializers.ValidationError({
                'role': 'Only an IT System Administrator can provision this role.'
            })
        is_registrar_student_creation = (
            self.instance is None
            and attrs.get('role', 'STUDENT') == 'STUDENT'
            and getattr(getattr(request, 'user', None), 'role', None) == 'REGISTRAR'
        )
        if is_registrar_student_creation and attrs.get('program') not in STUDENT_PROGRAM_OPTIONS:
            raise serializers.ValidationError({
                'program': f"Choose one of: {', '.join(STUDENT_PROGRAM_OPTIONS)}."
            })
        return attrs

    def create(self, validated_data):
        password = validated_data.pop('password', None) or 'password'
        validated_data.pop('full_name', None)
        validated_data.pop('id', None)
        user = User.objects.create_user(password=password, **validated_data)
        return user

    def update(self, instance, validated_data):
        password = validated_data.pop('password', None)
        if password:
            instance.set_password(password)

        validated_data.pop('full_name', None)
        validated_data.pop('id', None)

        for attr, value in validated_data.items():
            setattr(instance, attr, value)

        instance.save()
        return instance


class UserCreateSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, required=True, validators=[validate_password])
    role = serializers.ChoiceField(
        choices=[choice for choice in User.ROLE_CHOICES if choice[0] != 'IT_ADMIN'],
        required=False,
    )

    class Meta:
        model = User
        fields = ['id', 'username', 'full_name', 'email', 'password', 'role', 'is_active']

    def create(self, validated_data):
        user = User.objects.create_user(**validated_data)
        return user


class StaffRegistrationSerializer(serializers.ModelSerializer):
    full_name = serializers.CharField(max_length=150)
    temporary_password = serializers.CharField(write_only=True, validators=[validate_password])
    role = serializers.ChoiceField(choices=STAFF_REGISTRATION_ROLES)
    is_active_registrar = serializers.BooleanField(required=False, default=False)

    class Meta:
        model = User
        fields = [
            'id', 'full_name', 'username', 'email', 'temporary_password',
            'role', 'department', 'is_active', 'is_active_registrar',
        ]
        read_only_fields = ['id', 'is_active']

    def validate(self, attrs):
        name = attrs.get('full_name', '').strip()
        if not name:
            raise serializers.ValidationError({'full_name': 'Full name is required.'})
        attrs['full_name'] = name
        attrs['department'] = attrs.get('department', '').strip()
        if not attrs['department']:
            raise serializers.ValidationError({'department': 'Department is required.'})
        if attrs.get('role') != 'REGISTRAR' and attrs.get('is_active_registrar'):
            raise serializers.ValidationError({
                'is_active_registrar': 'Only a Registrar can be designated as active Registrar.'
            })
        return attrs

    def create(self, validated_data):
        name = validated_data.pop('full_name')
        password = validated_data.pop('temporary_password')
        names = name.split()
        validated_data['first_name'] = names[0]
        validated_data['last_name'] = ' '.join(names[1:])
        return User.objects.create_user(password=password, **validated_data)


# ---------- COURSE ----------
class CourseSerializer(serializers.ModelSerializer):
    instructor_name = serializers.CharField(source='instructor.full_name', read_only=True)

    class Meta:
        model = Course
        fields = '__all__'


class CourseScheduleSerializer(serializers.ModelSerializer):
    course_code = serializers.CharField(source='course.course_code', read_only=True)
    course_title = serializers.CharField(source='course.course_title', read_only=True)
    instructor_id = serializers.IntegerField(source='course.instructor_id', read_only=True)
    instructor_name = serializers.CharField(source='course.instructor.full_name', read_only=True)
    department = serializers.CharField(source='course.department', read_only=True)

    class Meta:
        model = CourseSchedule
        fields = '__all__'
        read_only_fields = ['id', 'created_at', 'updated_at']

    def validate(self, attrs):
        start_time = attrs.get('start_time', getattr(self.instance, 'start_time', None))
        end_time = attrs.get('end_time', getattr(self.instance, 'end_time', None))
        if start_time and end_time and end_time <= start_time:
            raise serializers.ValidationError({
                'end_time': 'End time must be later than start time.'
            })
        if 'room' in attrs:
            attrs['room'] = attrs['room'].strip()
            if not attrs['room']:
                raise serializers.ValidationError({'room': 'Room is required.'})
        return attrs


# ---------- COURSE MATERIAL ----------
class CourseMaterialSerializer(serializers.ModelSerializer):
    file = serializers.FileField(write_only=True, required=False)

    class Meta:
        model = CourseMaterial
        fields = '__all__'
        read_only_fields = ['id', 'uploaded_at']
        extra_kwargs = {
            'file_url': {'required': False, 'allow_blank': True, 'allow_null': True},
            'file_name': {'required': False, 'allow_blank': True, 'allow_null': True},
            'file_size': {'required': False, 'allow_blank': True, 'allow_null': True},
            'file_data': {'required': False, 'allow_blank': True, 'allow_null': True},
            'chapter_week': {'required': False, 'allow_blank': True, 'allow_null': True},
            'instructor_name': {'required': False, 'allow_blank': True, 'allow_null': True},
            'description': {'required': False, 'allow_blank': True},
        }

    def _encode_uploaded_file(self, validated_data):
        uploaded_file = validated_data.pop('file', None)
        if uploaded_file is None:
            return validated_data

        content = b''.join(uploaded_file.chunks())
        content_type = mimetypes.guess_type(uploaded_file.name)[0] or 'application/octet-stream'
        validated_data['file_data'] = (
            f'data:{content_type};base64,{base64.b64encode(content).decode("ascii")}'
        )
        validated_data.setdefault('file_name', uploaded_file.name)
        size = uploaded_file.size
        validated_data.setdefault(
            'file_size',
            f'{size / (1024 * 1024):.1f} MB'
            if size >= 1024 * 1024
            else f'{size / 1024:.1f} KB' if size >= 1024
            else f'{size} B',
        )
        return validated_data

    def create(self, validated_data):
        return super().create(self._encode_uploaded_file(validated_data))

    def update(self, instance, validated_data):
        return super().update(instance, self._encode_uploaded_file(validated_data))


# ---------- ANNOUNCEMENT ----------
class AnnouncementSerializer(serializers.ModelSerializer):
    class Meta:
        model = Announcement
        fields = '__all__'
        read_only_fields = ['target_role', 'recipient', 'calendar_event']
        extra_kwargs = {
            'course': {'required': False, 'allow_null': True},
            'course_title': {'required': False, 'allow_blank': True},
            'posted_by': {'required': True, 'allow_blank': False},
            'posted_at': {'required': False, 'read_only': True},
        }


class AcademicCalendarEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = AcademicCalendarEvent
        fields = '__all__'
        read_only_fields = ['id', 'is_published', 'published_at', 'published_by']

    def validate(self, attrs):
        start_date = attrs.get('start_date', getattr(self.instance, 'start_date', None))
        end_date = attrs.get('end_date', getattr(self.instance, 'end_date', None))
        if start_date and end_date and end_date < start_date:
            raise serializers.ValidationError({
                'end_date': 'End date must be on or after the start date.'
            })
        return attrs


# ---------- ASSIGNMENT ----------
class AssignmentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Assignment
        fields = '__all__'


# ---------- SUBMISSION ----------
class SubmissionSerializer(serializers.ModelSerializer):
    file_url = serializers.SerializerMethodField(read_only=True)

    class Meta:
        model = Submission
        fields = '__all__'
        read_only_fields = [
            'id',
            'submitted_at',
            'student',
            'student_name',
            'course',
            'assignment_title',
        ]

    def get_file_url(self, obj):
        if obj.file:
            request = self.context.get('request')
            if request:
                return request.build_absolute_uri(obj.file.url)
            return obj.file.url
        return None


# ---------- QUESTION ----------
class QuestionSerializer(serializers.ModelSerializer):
    class Meta:
        model = Question
        fields = '__all__'


# ---------- EXAM ----------
class ExamSerializer(serializers.ModelSerializer):
    questions = QuestionSerializer(many=True, read_only=True)
    question_ids = serializers.PrimaryKeyRelatedField(
        many=True,
        queryset=Question.objects.all(),
        required=False,
        write_only=True,
        source='questions',
    )

    class Meta:
        model = Exam
        fields = '__all__'
        read_only_fields = ['id', 'created_at', 'updated_at', 'pushed_at']
        extra_kwargs = {
            'is_pushed': {'required': False},
            'pushed_at': {'required': False, 'read_only': True},
            'created_by': {'required': False, 'allow_blank': True, 'allow_null': True},
            'category': {'required': False, 'allow_blank': True, 'allow_null': True},
            'status': {'required': False},
        }

    def create(self, validated_data):
        questions = validated_data.pop('questions', [])
        exam = Exam.objects.create(**validated_data)
        exam.questions.set(questions)
        return exam

    def update(self, instance, validated_data):
        questions = validated_data.pop('questions', None)
        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        instance.save()
        if questions is not None:
            instance.questions.set(questions)
        return instance


# ---------- EXAM ATTEMPT ----------
class ExamAttemptSerializer(serializers.ModelSerializer):
    class Meta:
        model = ExamAttempt
        fields = '__all__'
        read_only_fields = ['id', 'started_at']
        extra_kwargs = {
            'exam_title': {'required': False, 'allow_blank': True},
            'student_name': {'required': False, 'allow_blank': True},
            'submitted_at': {'required': False, 'allow_null': True},
            'score': {'required': False, 'allow_null': True},
            'status': {'required': False},
        }

    def create(self, validated_data):
        exam = validated_data.get('exam')
        student = validated_data.get('student')

        if exam and not validated_data.get('exam_title'):
            validated_data['exam_title'] = exam.exam_title

        if student and not validated_data.get('student_name'):
            validated_data['student_name'] = (
                getattr(student, 'full_name', None) or student.username or 'Student'
            )

        return super().create(validated_data)


# ---------- GRADE ----------
class GradeSerializer(serializers.ModelSerializer):
    class Meta:
        model = Grade
        fields = '__all__'


# ---------- TRANSCRIPT ----------
class TranscriptSerializer(serializers.ModelSerializer):
    grades = serializers.SerializerMethodField()
    student_name = serializers.CharField(source='student.full_name', read_only=True)
    student_id_display = serializers.CharField(source='student.student_id', read_only=True)
    student_department = serializers.CharField(source='student.department', read_only=True)
    student_program = serializers.CharField(source='student.program', read_only=True)

    class Meta:
        model = Transcript
        fields = '__all__'

    def get_grades(self, obj):
        grades = (
            Grade.objects
            .filter(student=obj.student, status='APPROVED')
            .order_by('course_code')
        )
        return GradeSerializer(grades, many=True).data


# ---------- ATTENDANCE RECORD ----------
class AttendanceRecordSerializer(serializers.ModelSerializer):
    class Meta:
        model = AttendanceRecord
        fields = '__all__'


# ---------- LIVE ATTENDANCE ----------
class AttendanceCheckInSerializer(serializers.ModelSerializer):
    class Meta:
        model = AttendanceCheckIn
        fields = [
            'id', 'session', 'student', 'student_name', 'status',
            'method', 'checked_in_at', 'ip_address',
        ]
        read_only_fields = ['id', 'checked_in_at']


class AttendanceSessionSerializer(serializers.ModelSerializer):
    check_ins = serializers.SerializerMethodField()
    checked_in_count = serializers.SerializerMethodField()
    seconds_remaining = serializers.SerializerMethodField()
    is_expired = serializers.BooleanField(read_only=True)
    check_in_code = serializers.SerializerMethodField()

    class Meta:
        model = AttendanceSession
        fields = [
            'id', 'course', 'course_code', 'course_title',
            'instructor', 'instructor_name', 'title', 'topic', 'location',
            'session_date', 'started_at', 'expires_at', 'ended_at',
            'check_in_code', 'status', 'late_after_minutes',
            'totals_applied', 'check_ins', 'checked_in_count',
            'seconds_remaining', 'is_expired',
        ]
        read_only_fields = [
            'id', 'course_code', 'course_title', 'instructor_name',
            'session_date', 'started_at', 'expires_at', 'ended_at',
            'status', 'totals_applied',
        ]

    def _request_user(self):
        return self.context.get('request').user if self.context.get('request') else None

    def get_check_in_code(self, obj):
        user = self._request_user()
        if user and getattr(user, 'role', None) == 'STUDENT':
            return None
        return obj.check_in_code

    def get_check_ins(self, obj):
        qs = obj.check_ins.all()
        user = self._request_user()
        if user and getattr(user, 'role', None) == 'STUDENT':
            qs = qs.filter(student=user)
        return AttendanceCheckInSerializer(qs, many=True).data

    def get_checked_in_count(self, obj):
        return obj.check_ins.count()

    def get_seconds_remaining(self, obj):
        if obj.status != 'OPEN':
            return 0
        return max(0, int((obj.expires_at - timezone.now()).total_seconds()))


# ---------- INSTRUCTOR EVALUATION ----------
class InstructorEvaluationSerializer(serializers.ModelSerializer):
    class Meta:
        model = InstructorEvaluation
        fields = '__all__'


# ---------- COURSE OUTLINE ----------
class CourseOutlineFormSerializer(serializers.ModelSerializer):
    class Meta:
        model = CourseOutlineForm
        fields = '__all__'


# ---------- LIBRARY RESOURCE ----------
class LibraryResourceSerializer(serializers.ModelSerializer):
    extension = serializers.SerializerMethodField()

    class Meta:
        model = LibraryResource
        fields = '__all__'
        read_only_fields = ['uploaded_by']

    def get_extension(self, instance):
        source = instance.file.name if instance.file else instance.file_url or ''
        path = source.split('?', 1)[0]
        filename = path.rsplit('/', 1)[-1]
        return filename.rsplit('.', 1)[-1].lower() if '.' in filename else ''

    def validate_file(self, uploaded_file):
        if uploaded_file is None:
            return uploaded_file

        extension = uploaded_file.name.rsplit('.', 1)[-1].lower() if '.' in uploaded_file.name else ''
        allowed_extensions = {
            'pdf', 'doc', 'docx', 'epub', 'ppt', 'pptx',
            'mp4', 'webm', 'mp3', 'wav',
        }
        if extension not in allowed_extensions:
            raise serializers.ValidationError(
                'Unsupported file type. Upload PDF, Word, EPUB, PowerPoint, MP4, WebM, MP3, or WAV files.'
            )

        resource_type = self.initial_data.get(
            'resource_type',
            getattr(self.instance, 'resource_type', None),
        )
        if extension in {'mp4', 'webm'} and resource_type != 'VIDEO':
            raise serializers.ValidationError('MP4 and WebM files must be cataloged as Video.')
        if extension in {'mp3', 'wav'} and resource_type != 'AUDIO':
            raise serializers.ValidationError('MP3 and WAV files must be cataloged as Audio.')
        if extension not in {'mp4', 'webm', 'mp3', 'wav'} and resource_type in {'VIDEO', 'AUDIO'}:
            raise serializers.ValidationError('Video and Audio resources require a matching media file.')
        return uploaded_file

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if instance.file:
            request = self.context.get('request')
            file_url = instance.file.url
            data['file_url'] = request.build_absolute_uri(file_url) if request else file_url
        return data


# ---------- PAYMENT TRANSACTION ----------
class PaymentTransactionSerializer(serializers.ModelSerializer):
    class Meta:
        model = PaymentTransaction
        fields = '__all__'
        read_only_fields = ['status', 'verified_by']


# ---------- MANUAL PAYMENT SUBMISSION ----------
class ManualPaymentSerializer(serializers.ModelSerializer):
    receipt = serializers.FileField(write_only=True)
    receipt_url = serializers.SerializerMethodField()
    receipt_name = serializers.SerializerMethodField()
    student_name = serializers.CharField(source='student.full_name', read_only=True)
    student_id = serializers.CharField(source='student.student_id', read_only=True)
    reviewed_by_name = serializers.CharField(
        source='reviewed_by.full_name',
        read_only=True,
        allow_null=True,
    )

    class Meta:
        model = ManualPayment
        fields = '__all__'
        read_only_fields = [
            'id', 'student', 'status', 'rejection_reason', 'reviewed_by', 'reviewed_at',
            'created_at', 'updated_at', 'receipt_url', 'receipt_name', 'student_name',
            'student_id', 'reviewed_by_name',
        ]

    def validate_amount(self, amount):
        if amount <= 0:
            raise serializers.ValidationError('Amount must be greater than zero.')
        return amount

    def validate_receipt(self, receipt):
        extension = os.path.splitext(receipt.name)[1].lower()
        if extension not in {'.pdf', '.jpg', '.jpeg', '.png', '.webp'}:
            raise serializers.ValidationError('Upload a PDF, JPG, PNG, or WEBP receipt.')
        max_size = 10 * 1024 * 1024
        if receipt.size > max_size:
            raise serializers.ValidationError('Receipt file must be 10 MB or smaller.')
        return receipt

    def get_receipt_url(self, instance):
        return reverse(
            'manual-payment-receipt',
            kwargs={'pk': instance.pk},
            request=self.context.get('request'),
        )

    def get_receipt_name(self, instance):
        return instance.receipt.name.rsplit('/', 1)[-1] if instance.receipt else ''


# ---------- SCHOLARSHIP ----------
class ScholarshipSerializer(serializers.ModelSerializer):
    class Meta:
        model = Scholarship
        fields = '__all__'


# ---------- MOE ADMISSION RECORD ----------
class MoEAdmissionRecordSerializer(serializers.ModelSerializer):
    class Meta:
        model = MoEAdmissionRecord
        fields = '__all__'


# ---------- CERTIFICATE RECORD ----------
class CertificateRecordSerializer(serializers.ModelSerializer):
    class Meta:
        model = CertificateRecord
        fields = '__all__'


# ---------- AUDIT LOG ----------
class AuditLogSerializer(serializers.ModelSerializer):
    class Meta:
        model = AuditLog
        fields = '__all__'


class RegistrationSlipSerializer(serializers.ModelSerializer):
    student_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        write_only=True,
        required=False,
    )
    student_name = serializers.CharField(source='student.full_name', read_only=True)
    student_identifier = serializers.CharField(source='student.student_id', read_only=True)
    dept_head_name = serializers.CharField(source='dept_head.full_name', read_only=True)
    reviewed_by_name = serializers.CharField(
        source='reviewed_by.full_name', read_only=True, allow_null=True,
    )

    class Meta:
        model = RegistrationSlip
        fields = [
            'id', 'student', 'student_ids', 'student_name', 'student_identifier',
            'dept_head', 'dept_head_name', 'academic_year', 'semester', 'items',
            'total_credits', 'status', 'rejection_reason', 'reviewed_by',
            'reviewed_by_name', 'reviewed_at', 'created_at', 'updated_at',
        ]
        read_only_fields = [
            'id', 'student', 'dept_head', 'total_credits', 'status',
            'rejection_reason', 'reviewed_by', 'reviewed_at', 'created_at',
            'updated_at',
        ]

    def validate(self, attrs):
        year = attrs.get('academic_year', getattr(self.instance, 'academic_year', None))
        semester = attrs.get('semester', getattr(self.instance, 'semester', None))
        if year is not None and year < 1:
            raise serializers.ValidationError({'academic_year': 'Academic year must be positive.'})
        if semester is not None and semester not in (1, 2):
            raise serializers.ValidationError({'semester': 'Semester must be 1 or 2.'})

        items = attrs.get('items')
        if items is None and self.instance:
            items = self.instance.items
        if not isinstance(items, list) or not items:
            raise serializers.ValidationError({'items': 'Add at least one course.'})

        validated_items = []
        seen_courses = set()
        total_credits = 0
        for index, item in enumerate(items):
            if not isinstance(item, dict):
                raise serializers.ValidationError({
                    'items': f'Course item {index + 1} must be an object.',
                })
            course_id = item.get('course_id', item.get('course'))
            try:
                course = Course.objects.get(pk=course_id)
            except (Course.DoesNotExist, TypeError, ValueError):
                raise serializers.ValidationError({
                    'items': f'Course item {index + 1} references an unknown course.',
                })
            if course.pk in seen_courses:
                raise serializers.ValidationError({
                    'items': f'{course.course_code} is included more than once.',
                })
            seen_courses.add(course.pk)
            credit_hours = item.get('credit_hours', course.credit_hours)
            if isinstance(credit_hours, bool) or not isinstance(credit_hours, int) or credit_hours <= 0:
                raise serializers.ValidationError({
                    'items': f'{course.course_code} must have positive integer credit hours.',
                })
            course_title = item.get('course_title', course.course_title)
            if (
                not isinstance(course_title, str)
                or not course_title.strip()
                or len(course_title.strip()) > 200
            ):
                raise serializers.ValidationError({
                    'items': f'{course.course_code} must have a title of 1 to 200 characters.',
                })
            category = item.get('category', getattr(course, 'category', None))
            if category is not None and (
                not isinstance(category, str)
                or not category.strip()
                or len(category.strip()) > 100
            ):
                raise serializers.ValidationError({
                    'items': f'{course.course_code} must have a valid category.',
                })
            validated_item = {
                'course_id': course.pk,
                'course_code': course.course_code,
                'course_title': course_title.strip(),
                'credit_hours': credit_hours,
            }
            if category is not None:
                validated_item['category'] = category.strip()
            validated_items.append(validated_item)
            total_credits += credit_hours

        max_credits = getattr(settings, 'REGISTRATION_SLIP_MAX_CREDITS', 24)
        if total_credits > max_credits:
            raise serializers.ValidationError({
                'total_credits': (
                    f'Total credits exceed the maximum of {max_credits} '
                    'credit hours for a registration slip.'
                ),
            })
        attrs['items'] = validated_items
        attrs['total_credits'] = total_credits

        student_ids = attrs.get('student_ids')
        if student_ids is not None:
            if not student_ids:
                raise serializers.ValidationError({'student_ids': 'Select at least one student.'})
            if len(set(student_ids)) != len(student_ids):
                raise serializers.ValidationError({'student_ids': 'Students must be unique.'})
            found = set(User.objects.filter(
                pk__in=student_ids, role='STUDENT',
            ).values_list('pk', flat=True))
            if found != set(student_ids):
                raise serializers.ValidationError({'student_ids': 'One or more students are invalid.'})
        elif self.instance is None:
            raise serializers.ValidationError({'student_ids': 'Select at least one student.'})
        return attrs


# ---------- SYSTEM SETTINGS ----------
class SystemSettingsSerializer(serializers.ModelSerializer):
    class Meta:
        model = SystemSettings
        fields = '__all__'


# ---------- STUDENT CLEARANCE ----------
class StudentClearanceSerializer(serializers.ModelSerializer):
    class Meta:
        model = StudentClearance
        fields = '__all__'


# ---------- FACILITY (Phase 3) ----------
class FacilitySerializer(serializers.ModelSerializer):
    class Meta:
        model = Facility
        fields = '__all__'
        read_only_fields = ['id', 'created_at', 'updated_at']


# ---------- FACILITY BOOKING (Phase 3) ----------
class FacilityBookingSerializer(serializers.ModelSerializer):
    facility_name = serializers.CharField(source='facility.name', read_only=True)
    facility_code = serializers.CharField(source='facility.facility_code', read_only=True)
    facility_campus = serializers.CharField(source='facility.campus', read_only=True)
    requester_name = serializers.CharField(source='requested_by.full_name', read_only=True, allow_null=True)
    approver_name = serializers.CharField(source='approved_by.full_name', read_only=True, allow_null=True)

    class Meta:
        model = FacilityBooking
        fields = [
            'id', 'facility', 'facility_name', 'facility_code', 'facility_campus',
            'requested_by', 'requester_name', 'approved_by', 'approver_name',
            'department', 'date', 'start_time', 'end_time', 'purpose',
            'expected_attendees', 'status', 'rejection_reason',
            'created_at', 'updated_at', 'approved_at',
        ]
        read_only_fields = [
            'id', 'requested_by', 'approved_by', 'department',
            'status', 'rejection_reason', 'created_at', 'updated_at', 'approved_at',
        ]

    def validate_facility(self, facility):
        if not facility.is_active:
            raise serializers.ValidationError('This facility is inactive and cannot be booked.')
        return facility

    def validate(self, data):
        facility = data.get('facility') or (self.instance.facility if self.instance else None)
        date = data.get('date') or (self.instance.date if self.instance else None)
        start_time = data.get('start_time') or (self.instance.start_time if self.instance else None)
        end_time = data.get('end_time') or (self.instance.end_time if self.instance else None)
        expected = data.get('expected_attendees')
        if expected is None and self.instance:
            expected = self.instance.expected_attendees

        if not (facility and date and start_time and end_time):
            return data

        if end_time <= start_time:
            raise serializers.ValidationError({'end_time': 'End time must be after start time.'})

        from datetime import datetime, timedelta
        from django.utils import timezone as _tz

        now = _tz.now()
        start_dt = _tz.make_aware(datetime.combine(date, start_time))
        end_dt = _tz.make_aware(datetime.combine(date, end_time))

        if start_dt < now - timedelta(minutes=1):
            raise serializers.ValidationError({'date': 'Bookings cannot start in the past.'})

        if facility.maintenance_until and facility.maintenance_until > now and start_dt < facility.maintenance_until:
            raise serializers.ValidationError({
                'facility': f'{facility.name} is under maintenance until {facility.maintenance_until.strftime("%Y-%m-%d %H:%M")}.',
            })

        if expected and facility.capacity and expected > facility.capacity:
            raise serializers.ValidationError({
                'expected_attendees': f'Exceeds facility capacity of {facility.capacity}.',
            })

        overlapping = FacilityBooking.objects.filter(
            facility=facility,
            date=date,
            status__in=['PENDING', 'APPROVED'],
        ).exclude(pk=self.instance.pk if self.instance else None)

        for b in overlapping:
            b_start = _tz.make_aware(datetime.combine(b.date, b.start_time))
            b_end = _tz.make_aware(datetime.combine(b.date, b.end_time))
            if start_dt < b_end and end_dt > b_start:
                raise serializers.ValidationError({
                    'date': f'Overlaps with existing booking: {b.purpose} ({b.start_time}-{b.end_time}).',
                })

        return data


# ---------- CAMPUS ALERT ----------
class CampusAlertSerializer(serializers.ModelSerializer):
    class Meta:
        model = CampusAlert
        fields = '__all__'


# ---------- CAMPUS MEDIA POST ----------
class CampusMediaPostSerializer(serializers.ModelSerializer):
    video_source = serializers.SerializerMethodField(read_only=True)

    class Meta:
        model = CampusMediaPost
        fields = [
            'id', 'title', 'description', 'category',
            'video_file', 'video_url', 'video_source',
            'thumbnail_url', 'posted_by', 'author_role',
            'posted_at', 'duration', 'views_count',
            'likes_count', 'featured', 'tags'
        ]
        read_only_fields = ['id', 'posted_at', 'views_count', 'likes_count']
        extra_kwargs = {
            'video_url': {'required': False, 'allow_blank': True, 'allow_null': True},
            'video_file': {'required': False},
            'duration': {'required': False, 'allow_blank': True, 'allow_null': True},
        }

    def get_video_source(self, obj):
        if obj.video_file:
            return obj.video_file.url
        return obj.video_url


# ---------- ZOOM CLASS SESSION ----------
class ZoomClassSessionSerializer(serializers.ModelSerializer):
    class Meta:
        model = ZoomClassSession
        fields = '__all__'
        read_only_fields = ['id', 'created_at', 'updated_at']
        extra_kwargs = {
            'course': {'required': False, 'allow_null': True},
            'passcode': {'required': False, 'allow_blank': True, 'allow_null': True},
            'topic': {'required': False, 'allow_blank': True, 'allow_null': True},
            'lecture_notes': {'required': False, 'allow_blank': True, 'allow_null': True},
            'recording_url': {'required': False, 'allow_blank': True, 'allow_null': True},
            'recording_duration': {'required': False, 'allow_blank': True, 'allow_null': True},
            'host_url': {'required': False, 'allow_blank': True, 'allow_null': True},
        }


# ---------- EXAM MONITORING EVENT ----------
class ExamMonitoringEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = ExamMonitoringEvent
        fields = '__all__'
        read_only_fields = ['id', 'timestamp']


# ✅ NEW: EXAM MONITORING SETTINGS
class ExamMonitoringSettingSerializer(serializers.ModelSerializer):
    class Meta:
        model = ExamMonitoringSetting
        fields = '__all__'


# ---------- DORMITORY MANAGEMENT ----------
class DormBlockSerializer(serializers.ModelSerializer):
    occupied_rooms = serializers.SerializerMethodField()
    available_rooms = serializers.SerializerMethodField()
    total_beds = serializers.SerializerMethodField()
    occupied_beds = serializers.SerializerMethodField()

    class Meta:
        model = DormBlock
        fields = [
            'id', 'block_name', 'gender_type', 'total_rooms',
            'occupied_rooms', 'available_rooms', 'total_beds', 'occupied_beds',
        ]

    def get_occupied_rooms(self, obj):
        return obj.rooms.filter(current_occupants_count__gt=0).count()

    def get_available_rooms(self, obj):
        return obj.rooms.filter(is_available=True).count()

    def get_total_beds(self, obj):
        return sum(room.capacity for room in obj.rooms.all())

    def get_occupied_beds(self, obj):
        return sum(room.current_occupants_count for room in obj.rooms.all())


class DormRoomSerializer(serializers.ModelSerializer):
    block_name = serializers.CharField(source='block.block_name', read_only=True)
    gender_type = serializers.CharField(source='block.gender_type', read_only=True)
    available_beds = serializers.SerializerMethodField()

    class Meta:
        model = DormRoom
        fields = [
            'id', 'block', 'block_name', 'gender_type', 'room_number', 'capacity',
            'current_occupants_count', 'available_beds', 'is_available',
        ]
        read_only_fields = ['id', 'current_occupants_count', 'available_beds', 'is_available']

    def get_available_beds(self, obj):
        return max(0, obj.capacity - obj.current_occupants_count)


class DormAssignmentSerializer(serializers.ModelSerializer):
    student_name = serializers.SerializerMethodField()
    room_number = serializers.CharField(source='room.room_number', read_only=True)
    block_name = serializers.CharField(source='room.block.block_name', read_only=True)
    gender_type = serializers.CharField(source='room.block.gender_type', read_only=True)

    class Meta:
        model = DormAssignment
        fields = [
            'id', 'student', 'student_name', 'room', 'room_number', 'block_name',
            'gender_type', 'assigned_date', 'academic_year', 'status',
        ]
        read_only_fields = ['id', 'status']
        extra_kwargs = {
            'academic_year': {'required': False, 'allow_blank': True, 'allow_null': True},
            'assigned_date': {'required': False},
        }

    def get_student_name(self, obj):
        full_name = getattr(obj.student, 'full_name', None)
        return full_name or obj.student_name or getattr(obj.student, 'username', '')

    def validate(self, attrs):
        room = attrs.get('room') or getattr(self.instance, 'room', None)
        status_value = attrs.get('status') or getattr(self.instance, 'status', 'ACTIVE')
        if room is not None and status_value == 'ACTIVE':
            active = (
                DormAssignment.objects
                .filter(room=room, status='ACTIVE')
                .exclude(pk=getattr(self.instance, 'pk', None))
                .count()
            )
            if active >= room.capacity:
                raise serializers.ValidationError({'room': 'This room is already full.'})
        return attrs


class DormMaintenanceRequestSerializer(serializers.ModelSerializer):
    room_number = serializers.CharField(source='room.room_number', read_only=True)
    block_name = serializers.CharField(source='room.block.block_name', read_only=True)
    reported_by_name = serializers.SerializerMethodField()

    class Meta:
        model = DormMaintenanceRequest
        fields = [
            'id', 'room', 'room_number', 'block_name', 'reported_by',
            'reported_by_name', 'issue_description', 'status', 'created_at',
        ]
        read_only_fields = ['id', 'reported_by', 'created_at']
        extra_kwargs = {
            'room': {'required': True},
            'issue_description': {'required': True, 'allow_blank': False},
            'status': {'required': False},
        }

    def get_reported_by_name(self, obj):
        return (
            getattr(obj.reported_by, 'full_name', None)
            or getattr(obj.reported_by, 'username', '')
        )


# =====================================================================
# MATERIAL MANAGEMENT SYSTEM (MMS) SERIALIZERS
# =====================================================================

class MaterialInventoryItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = MaterialInventoryItem
        fields = '__all__'
        read_only_fields = ['id', 'totalValueETB', 'lastRestocked']


class RequisitionItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = RequisitionItem
        exclude = ['requisition']
        read_only_fields = ['id']


class MaterialRequisitionSerializer(serializers.ModelSerializer):
    items = RequisitionItemSerializer(many=True, required=False)

    class Meta:
        model = MaterialRequisition
        fields = '__all__'
        read_only_fields = ['id', 'requestedDate']
        # ✅ FIX: requisitionNumber is auto-generated in create(), so the
        # client must not be required to send it (DRF validates BEFORE create()).
        extra_kwargs = {
            'requisitionNumber': {'required': False, 'allow_blank': True},
        }

    @transaction.atomic
    def create(self, validated_data):
        items_data = validated_data.pop('items', [])

        if not validated_data.get('requisitionNumber'):
            last = MaterialRequisition.objects.order_by('-id').first()
            next_id = (last.id + 1) if last else 1
            validated_data['requisitionNumber'] = f"REQ-{timezone.now().year}-{next_id:04d}"

        requisition = MaterialRequisition.objects.create(**validated_data)
        for item_data in items_data:
            item_data.pop('id', None)
            RequisitionItem.objects.create(requisition=requisition, **item_data)

        return requisition


class FixedAssetItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = FixedAssetItem
        fields = '__all__'
        read_only_fields = ['id', 'purchaseDate']


class GoodsReceivingItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = GoodsReceivingItem
        exclude = ['grn']
        read_only_fields = ['id']
        # ✅ FIX: totalCostETB is calculated in the parent create()
        extra_kwargs = {
            'totalCostETB': {'required': False},
        }


class GoodsReceivingRecordSerializer(serializers.ModelSerializer):
    items = GoodsReceivingItemSerializer(many=True, required=False)

    class Meta:
        model = GoodsReceivingRecord
        fields = '__all__'
        read_only_fields = ['id', 'receivedDate']
        extra_kwargs = {
            'grnNumber': {'required': False, 'allow_blank': True},
            'totalAmountETB': {'required': False},
        }

    @transaction.atomic
    def create(self, validated_data):
        items_data = validated_data.pop('items', [])

        if not validated_data.get('grnNumber'):
            last = GoodsReceivingRecord.objects.order_by('-id').first()
            next_id = (last.id + 1) if last else 1
            validated_data['grnNumber'] = f"GRN-{timezone.now().year}-{next_id:04d}"

        record = GoodsReceivingRecord.objects.create(**validated_data)

        total = 0
        for item_data in items_data:
            item_data.pop('id', None)

            # ✅ FIX: Force backend calculation for line total to prevent 0 ETB bug
            qty = float(item_data.get('quantityReceived', 0))
            cost = float(item_data.get('unitCostETB', 0))
            item_data['totalCostETB'] = qty * cost

            line = GoodsReceivingItem.objects.create(grn=record, **item_data)
            total += line.totalCostETB

            # Update Inventory & Create Bin Card Entry
            inv = MaterialInventoryItem.objects.filter(id=item_data['itemId']).first()
            if inv:
                inv.quantityInStock += item_data['quantityReceived']
                inv.status = (
                    'OUT_OF_STOCK' if inv.quantityInStock == 0
                    else 'LOW_STOCK' if inv.quantityInStock <= inv.minThreshold
                    else 'IN_STOCK'
                )
                inv.totalValueETB = inv.quantityInStock * inv.unitCostETB
                inv.save(update_fields=['quantityInStock', 'status', 'totalValueETB'])

                StockBinCardEntry.objects.create(
                    itemId=str(inv.id),
                    itemCode=inv.itemCode,
                    itemName=inv.name,
                    voucherType='MODEL_19_RECEIPT',
                    voucherNumber=record.grnNumber,
                    warehouseLocation=record.warehouseLocation,
                    quantityIn=item_data['quantityReceived'],
                    quantityOut=0,
                    balanceStock=inv.quantityInStock,
                    performedBy=record.receivedBy,
                    remarks=f"Received against {record.poNumber}",
                )

        record.totalAmountETB = total
        record.save(update_fields=['totalAmountETB'])
        return record


class UniversityVendorSerializer(serializers.ModelSerializer):
    class Meta:
        model = UniversityVendor
        fields = '__all__'
        read_only_fields = ['id']


class PurchaseOrderItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = PurchaseOrderItem
        exclude = ['po']
        read_only_fields = ['id']
        # ✅ FIX: lineTotalETB is calculated in the parent create()
        extra_kwargs = {
            'lineTotalETB': {'required': False},
        }


class PurchaseOrderSerializer(serializers.ModelSerializer):
    items = PurchaseOrderItemSerializer(many=True, required=False)

    class Meta:
        model = PurchaseOrder
        fields = '__all__'
        read_only_fields = ['id', 'issueDate']
        # ✅ FIX: poNumber and totals are generated/calculated in create()
        extra_kwargs = {
            'poNumber': {'required': False, 'allow_blank': True},
            'subtotalETB': {'required': False},
            'vatAmountETB': {'required': False},
            'grandTotalETB': {'required': False},
        }

    @transaction.atomic
    def create(self, validated_data):
        items_data = validated_data.pop('items', [])

        if not validated_data.get('poNumber'):
            last = PurchaseOrder.objects.order_by('-id').first()
            next_id = (last.id + 1) if last else 1
            validated_data['poNumber'] = f"PO-MAU-{timezone.now().year}-{next_id:04d}"

        # ✅ FIX: Force backend calculation for PO totals
        subtotal = 0
        for item_data in items_data:
            qty = float(item_data.get('quantityOrdered', 0))
            price = float(item_data.get('unitPriceETB', 0))
            line_total = qty * price
            item_data['lineTotalETB'] = line_total
            subtotal += line_total

        vat = subtotal * 0.15
        grand_total = subtotal + vat

        validated_data['subtotalETB'] = subtotal
        validated_data['vatAmountETB'] = vat
        validated_data['grandTotalETB'] = grand_total

        po = PurchaseOrder.objects.create(**validated_data)
        for item_data in items_data:
            item_data.pop('id', None)
            PurchaseOrderItem.objects.create(po=po, **item_data)

        return po


class AssetDisposalRecordSerializer(serializers.ModelSerializer):
    class Meta:
        model = AssetDisposalRecord
        fields = '__all__'
        read_only_fields = ['id', 'committeeApprovedDate']


class HazardousMaterialRecordSerializer(serializers.ModelSerializer):
    class Meta:
        model = HazardousMaterialRecord
        fields = '__all__'
        read_only_fields = ['id']


class StockBinCardEntrySerializer(serializers.ModelSerializer):
    class Meta:
        model = StockBinCardEntry
        fields = '__all__'
        read_only_fields = ['id', 'timestamp']


class DepartmentStoreBudgetSerializer(serializers.ModelSerializer):
    class Meta:
        model = DepartmentStoreBudget
        fields = '__all__'
        read_only_fields = ['id']


class DonationGrantAssetSerializer(serializers.ModelSerializer):
    class Meta:
        model = DonationGrantAsset
        fields = '__all__'
        read_only_fields = ['id']


class InterStoreTransferItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = InterStoreTransferItem
        exclude = ['transfer']
        read_only_fields = ['id']


class InterStoreTransferRecordSerializer(serializers.ModelSerializer):
    items = InterStoreTransferItemSerializer(many=True, required=False)

    class Meta:
        model = InterStoreTransferRecord
        fields = '__all__'
        read_only_fields = ['id', 'initiatedDate']
        # ✅ FIX: transferNumber is auto-generated in create()
        extra_kwargs = {
            'transferNumber': {'required': False, 'allow_blank': True},
        }

    @transaction.atomic
    def create(self, validated_data):
        items_data = validated_data.pop('items', [])

        if not validated_data.get('transferNumber'):
            last = InterStoreTransferRecord.objects.order_by('-id').first()
            next_id = (last.id + 1) if last else 1
            validated_data['transferNumber'] = f"M21-{timezone.now().year}-{next_id:04d}"

        transfer = InterStoreTransferRecord.objects.create(**validated_data)
        for item_data in items_data:
            item_data.pop('id', None)
            InterStoreTransferItem.objects.create(transfer=transfer, **item_data)

        return transfer


class PropertyReturnItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = PropertyReturnItem
        exclude = ['return_record']
        read_only_fields = ['id']


class PropertyReturnRecordSerializer(serializers.ModelSerializer):
    items = PropertyReturnItemSerializer(many=True, required=False)

    class Meta:
        model = PropertyReturnRecord
        fields = '__all__'
        read_only_fields = ['id', 'returnDate']
        # ✅ FIX: voucherNumber is auto-generated in create()
        extra_kwargs = {
            'voucherNumber': {'required': False, 'allow_blank': True},
        }

    @transaction.atomic
    def create(self, validated_data):
        items_data = validated_data.pop('items', [])

        if not validated_data.get('voucherNumber'):
            last = PropertyReturnRecord.objects.order_by('-id').first()
            next_id = (last.id + 1) if last else 1
            validated_data['voucherNumber'] = f"M23-{timezone.now().year}-{next_id:04d}"

        record = PropertyReturnRecord.objects.create(**validated_data)
        for item_data in items_data:
            item_data.pop('id', None)
            PropertyReturnItem.objects.create(return_record=record, **item_data)

        return record


class CampusGatePassRecordSerializer(serializers.ModelSerializer):
    class Meta:
        model = CampusGatePassRecord
        fields = '__all__'
        read_only_fields = ['id', 'authorizedDate']


class MaintenanceWorkOrderSerializer(serializers.ModelSerializer):
    class Meta:
        model = MaintenanceWorkOrder
        fields = '__all__'
        read_only_fields = ['id', 'reportedDate']


class PhysicalAuditEntrySerializer(serializers.ModelSerializer):
    class Meta:
        model = PhysicalAuditEntry
        fields = '__all__'
        read_only_fields = ['id', 'auditDate']


# =====================================================================
# HARDWARE & IOT SERIALIZERS
# =====================================================================
# =====================================================================
# HARDWARE & IOT SERIALIZERS
# =====================================================================

class SmartIoTDeviceSerializer(serializers.ModelSerializer):
    class Meta:
        model = SmartIoTDevice
        exclude = ('cameraUsernameEnc', 'cameraPasswordEnc')
        read_only_fields = ['id', 'lastHeartbeat']


class SecurityCameraFeedSerializer(serializers.ModelSerializer):
    class Meta:
        model = SecurityCameraFeed
        fields = '__all__'
        read_only_fields = ['id']


class BiometricAttendanceEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = BiometricAttendanceEvent
        fields = '__all__'
        read_only_fields = ['id', 'timestamp']


class IoTHardwareAlertSerializer(serializers.ModelSerializer):
    class Meta:
        model = IoTHardwareAlert
        fields = '__all__'
        read_only_fields = ['id', 'timestamp']