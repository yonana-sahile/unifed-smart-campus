import time
from rest_framework import serializers
from django.core.exceptions import ValidationError as DjangoValidationError
from django.contrib.auth.password_validation import validate_password
from django.db import transaction
from django.utils import timezone
from .models import *


# ---------- USER ----------
def _apply_full_name(validated_data, full_name):
    parts = full_name.strip().split()
    validated_data['first_name'] = parts[0] if parts else ''
    validated_data['last_name'] = ' '.join(parts[1:])


class UserSerializer(serializers.ModelSerializer):
    full_name = serializers.CharField(required=False)
    password = serializers.CharField(
        write_only=True,
        required=False,
        allow_blank=True,
        validators=[validate_password],
    )

    class Meta:
        model = User
        fields = [
            'id', 'username', 'full_name', 'email', 'role', 'is_active',
            'avatar_url', 'phone_number', 'student_id', 'academic_year',
            'semester', 'program', 'gpa', 'cgpa', 'outstanding_fees',
            'cost_sharing_balance', 'instructor_id', 'department',
            'specialization', 'office_hours', 'staff_id', 'library_section',
            'officer_id', 'bio',
            'password',
        ]
        read_only_fields = ['id']
        extra_kwargs = {
            'avatar_url': {'required': False, 'allow_blank': True, 'allow_null': True},
        }

    def get_fields(self):
        fields = super().get_fields()
        if self.instance is not None:
            fields.pop('password', None)

        request = self.context.get('request')
        user = getattr(request, 'user', None)

        privileged_roles = ('ADMIN', 'REGISTRAR')

        protected_fields = [
            'role',
            'is_active',
            'student_id',
            'academic_year',
            'semester',
            'program',
            'gpa',
            'cgpa',
            'outstanding_fees',
            'cost_sharing_balance',
            'instructor_id',
            'department',
            'specialization',
            'office_hours',
            'staff_id',
            'library_section',
            'officer_id',
        ]

        if not user or not user.is_authenticated or user.role not in privileged_roles:
            for field_name in protected_fields:
                if field_name in fields:
                    fields[field_name].read_only = True

        return fields

    def create(self, validated_data):
        password = validated_data.pop('password', None)
        if not password:
            raise serializers.ValidationError({'password': 'A password is required.'})
        full_name = validated_data.pop('full_name', '')
        if full_name:
            _apply_full_name(validated_data, full_name)
        validated_data.pop('id', None)
        user = User.objects.create_user(password=password, **validated_data)
        return user

    def update(self, instance, validated_data):
        full_name = validated_data.pop('full_name', None)
        if full_name is not None:
            _apply_full_name(validated_data, full_name)
        validated_data.pop('id', None)

        for attr, value in validated_data.items():
            setattr(instance, attr, value)

        instance.save()
        return instance


class StudentDirectorySerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ['id', 'username', 'full_name', 'email', 'role', 'is_active', 'avatar_url', 'department']


class InstructorStudentSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = [
            'id', 'username', 'full_name', 'email', 'role', 'is_active',
            'avatar_url', 'student_id', 'department', 'program',
        ]


class UserCreateSerializer(serializers.ModelSerializer):
    full_name = serializers.CharField()
    password = serializers.CharField(write_only=True, required=True, validators=[validate_password])

    class Meta:
        model = User
        fields = ['id', 'username', 'full_name', 'email', 'password']

    def create(self, validated_data):
        validated_data.pop('role', None)
        validated_data.pop('is_active', None)
        full_name = validated_data.pop('full_name')
        _apply_full_name(validated_data, full_name)
        user = User.objects.create_user(
            role='STUDENT',
            is_active=True,
            **validated_data,
        )
        return user


class PasswordChangeSerializer(serializers.Serializer):
    current_password = serializers.CharField(write_only=True, trim_whitespace=False)
    new_password = serializers.CharField(write_only=True, trim_whitespace=False)

    def validate_new_password(self, value):
        request = self.context.get('request')
        try:
            validate_password(value, user=getattr(request, 'user', None))
        except DjangoValidationError as exc:
            raise serializers.ValidationError(exc.messages) from exc
        return value


# ---------- COURSE ----------
class CourseSerializer(serializers.ModelSerializer):
    instructor_name = serializers.CharField(source='instructor.full_name', read_only=True)

    class Meta:
        model = Course
        fields = '__all__'


# ---------- COURSE MATERIAL ----------
class CourseMaterialSerializer(serializers.ModelSerializer):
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


# ---------- ANNOUNCEMENT ----------
class AnnouncementSerializer(serializers.ModelSerializer):
    class Meta:
        model = Announcement
        fields = '__all__'
        extra_kwargs = {
            'course': {'required': False, 'allow_null': True},
            'course_title': {'required': False, 'allow_blank': True},
            'posted_by': {'required': True, 'allow_blank': False},
            'posted_at': {'required': False, 'read_only': True},
        }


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
        read_only_fields = ['id', 'submitted_at']

    def get_fields(self):
        fields = super().get_fields()
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        if getattr(user, 'role', None) == 'STUDENT':
            for name in (
                'student', 'student_name', 'course', 'assignment_title',
                'score', 'feedback', 'status', 'submitted_at',
            ):
                fields[name].read_only = True
            if self.instance is not None:
                fields['assignment'].read_only = True
        elif self.instance is not None:
            for name in (
                'student', 'student_name', 'course', 'assignment',
                'assignment_title', 'submitted_at',
            ):
                fields[name].read_only = True
        return fields

    def validate(self, attrs):
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        if getattr(user, 'role', None) == 'STUDENT':
            protected = {
                'student', 'student_name', 'course', 'assignment_title',
                'score', 'feedback', 'status', 'submitted_at',
            }
            if self.instance is not None:
                protected.add('assignment')
            supplied = protected.intersection(self.initial_data)
            if supplied:
                raise serializers.ValidationError({
                    name: 'This field is managed by the server or instructor.'
                    for name in supplied
                })

        assignment = attrs.get('assignment') or getattr(self.instance, 'assignment', None)
        course = attrs.get('course') or getattr(self.instance, 'course', None)
        if assignment and course and assignment.course_id != course.id:
            raise serializers.ValidationError({'course': 'Course must match the assignment.'})
        return attrs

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
        read_only_fields = ['id', 'created_by']


class StudentExamQuestionSerializer(serializers.ModelSerializer):
    class Meta:
        model = Question
        fields = ['id', 'question_text', 'question_type', 'options', 'marks']


class ReleasedExamQuestionSerializer(StudentExamQuestionSerializer):
    class Meta(StudentExamQuestionSerializer.Meta):
        fields = StudentExamQuestionSerializer.Meta.fields + ['correct_answer']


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
            'is_pushed': {'read_only': True},
            'pushed_at': {'required': False, 'read_only': True},
            'created_by': {'read_only': True},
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


class StudentExamSerializer(serializers.ModelSerializer):
    questions = serializers.SerializerMethodField()

    class Meta:
        model = Exam
        fields = [
            'id', 'course', 'course_title', 'exam_title', 'exam_date',
            'duration_minutes', 'total_marks', 'instructions', 'questions',
            'status', 'is_pushed', 'pushed_at', 'created_by', 'category',
        ]

    def get_questions(self, obj):
        request = self.context.get('request')
        may_review_answers = (
            obj.status == 'GRADED'
            and request is not None
            and getattr(request.user, 'is_authenticated', False)
            and Grade.objects.filter(
                student=request.user,
                course=obj.course,
            ).exists()
            and ExamAttempt.objects.filter(
                exam=obj,
                student=request.user,
                status='SUBMITTED',
            ).exists()
        )
        serializer_class = (
            ReleasedExamQuestionSerializer
            if may_review_answers
            else StudentExamQuestionSerializer
        )
        return serializer_class(
            obj.questions.all(),
            many=True,
            context=self.context,
        ).data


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
            'student': {'required': False},
        }

    def get_fields(self):
        fields = super().get_fields()
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        if getattr(user, 'role', None) == 'STUDENT':
            for name in (
                'student', 'student_name', 'exam_title', 'score',
                'status', 'submitted_at', 'started_at',
            ):
                fields[name].read_only = True
        elif self.instance is not None:
            for name in (
                'id', 'exam', 'exam_title', 'student', 'student_name',
                'started_at', 'answers', 'score', 'status', 'submitted_at',
            ):
                fields[name].read_only = True
        return fields

    def validate(self, attrs):
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        if 'answers' in attrs and not isinstance(attrs['answers'], dict):
            raise serializers.ValidationError({'answers': 'Answers must be an object.'})
        if getattr(user, 'role', None) == 'STUDENT':
            protected = {
                'student', 'student_name', 'exam_title', 'score',
                'status', 'submitted_at', 'started_at',
            }
            supplied = protected.intersection(self.initial_data)
            if supplied:
                raise serializers.ValidationError({
                    name: 'This field is managed by the server.'
                    for name in supplied
                })
            if self.instance and self.instance.status != 'IN_PROGRESS' and 'answers' in self.initial_data:
                raise serializers.ValidationError({
                    'answers': 'Submitted exam answers cannot be changed.'
                })
        elif user is not None and getattr(user, 'is_authenticated', False):
            protected = {'score', 'status', 'student', 'exam', 'exam_title', 'student_name'}
            supplied = protected.intersection(self.initial_data)
            if supplied:
                raise serializers.ValidationError({
                    name: 'Exam attempt fields are managed by the server.'
                    for name in supplied
                })
        return attrs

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

    def get_fields(self):
        fields = super().get_fields()
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        role = getattr(user, 'role', None)

        if role == 'STUDENT':
            for field in fields.values():
                field.read_only = True
        elif role == 'INSTRUCTOR' and self.instance is not None:
            for name in (
                'id', 'student', 'student_name', 'course', 'course_title',
                'course_code', 'credit_hours', 'semester', 'created_at',
                'updated_at',
            ):
                fields[name].read_only = True
        elif role in ('REGISTRAR', 'DEAN', 'DEPARTMENT_HEAD'):
            for name, field in fields.items():
                if name not in ('status', 'comments'):
                    field.read_only = True
        return fields

    def validate(self, attrs):
        request = self.context.get('request')
        role = getattr(getattr(request, 'user', None), 'role', None)
        if role == 'INSTRUCTOR':
            if attrs.get('status') in ('APPROVED', 'RETURNED'):
                raise serializers.ValidationError({
                    'status': 'Only academic approvers may approve or return grades.'
                })
        elif role in ('REGISTRAR', 'DEAN', 'DEPARTMENT_HEAD'):
            if any(name in self.initial_data for name in (
                'continuous_assessment_score', 'mid_exam_score', 'final_exam_score',
                'total_grade', 'letter_grade', 'grade_point',
            )):
                raise serializers.ValidationError(
                    'Academic approvers may update grade status, not scores.'
                )
            status_value = attrs.get('status')
            if status_value in ('APPROVED', 'RETURNED') and self.instance and self.instance.status != 'SUBMITTED':
                raise serializers.ValidationError({
                    'status': 'Only submitted grades may be approved or returned.'
                })
        return attrs


# ---------- TRANSCRIPT ----------
class TranscriptSerializer(serializers.ModelSerializer):
    grades = GradeSerializer(many=True, read_only=True)

    class Meta:
        model = Transcript
        fields = '__all__'


# ---------- ATTENDANCE RECORD ----------
class AttendanceRecordSerializer(serializers.ModelSerializer):
    class Meta:
        model = AttendanceRecord
        fields = '__all__'
        read_only_fields = ['id', 'attendance_percentage', 'meets_minimum']

    def get_fields(self):
        fields = super().get_fields()
        if self.instance is not None:
            # Prevent changing student/course relationships on update.
            for name in ('student', 'course'):
                if name in fields:
                    fields[name].read_only = True
        return fields

    def validate(self, attrs):
        total = attrs.get('total_sessions')
        attended = attrs.get('attended_sessions')
        instance = self.instance
        if total is None and instance is not None:
            total = instance.total_sessions
        if attended is None and instance is not None:
            attended = instance.attended_sessions
        if total is not None and total < 0:
            raise serializers.ValidationError({'total_sessions': 'Total sessions must be >= 0.'})
        if attended is not None and attended < 0:
            raise serializers.ValidationError({'attended_sessions': 'Attended sessions must be >= 0.'})
        if total is not None and attended is not None and attended > total:
            raise serializers.ValidationError({
                'attended_sessions': 'Attended sessions cannot exceed total sessions.',
            })
        return attrs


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
    class Meta:
        model = LibraryResource
        fields = '__all__'


# ---------- PAYMENT TRANSACTION ----------
class PaymentTransactionSerializer(serializers.ModelSerializer):
    class Meta:
        model = PaymentTransaction
        fields = '__all__'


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
ZOOM_ATTENDEE_TTL_SECONDS = 120


class ZoomClassSessionSerializer(serializers.ModelSerializer):
    instructor_name = serializers.CharField(read_only=True)
    course_code = serializers.CharField(read_only=True)
    course_title = serializers.CharField(read_only=True)

    class Meta:
        model = ZoomClassSession
        fields = '__all__'
        read_only_fields = [
            'id',
            'created_at',
            'updated_at',
            'status',
            'active_attendees',
            'chat_messages',
        ]

    def get_fields(self):
        fields = super().get_fields()
        request = self.context.get('request')
        user = getattr(request, 'user', None)

        if (
            user
            and user.is_authenticated
            and getattr(user, 'role', None) in ('INSTRUCTOR', 'DEPARTMENT_HEAD')
            and 'instructor' in fields
        ):
            fields['instructor'].read_only = True

        return fields

    def to_representation(self, instance):
        data = super().to_representation(instance)
        request = self.context.get('request')
        user = getattr(request, 'user', None)

        is_authenticated = bool(user and user.is_authenticated)

        is_owner = (
            is_authenticated
            and (
                instance.instructor_id == user.id
                or getattr(user, 'role', None) in ('ADMIN', 'REGISTRAR')
            )
        )

        is_admitted = False

        if is_authenticated and getattr(user, 'role', None) == 'STUDENT':
            is_admitted = ZoomClassAdmission.objects.filter(
                session=instance,
                student=user,
                status='ADMITTED',
            ).exists()

        if not is_owner:
            for field_name in (
                'host_url',
                'passcode',
                'presentation_pdf_public_id',
                'join_url',
            ):
                data.pop(field_name, None)

        if getattr(user, 'role', None) == 'STUDENT' and not is_admitted:
            for field_name in (
                'chat_messages',
                'active_attendees',
                'presentation_pdf_url',
            ):
                data.pop(field_name, None)

        if isinstance(data.get('active_attendees'), list):
            cutoff = time.time() - ZOOM_ATTENDEE_TTL_SECONDS
            fresh_attendees = []

            for attendee in data['active_attendees']:
                if not isinstance(attendee, dict):
                    continue

                try:
                    last_seen = float(attendee.get('lastSeen', 0))
                except (TypeError, ValueError):
                    continue

                if last_seen >= cutoff:
                    fresh_attendees.append(attendee)

            data['active_attendees'] = fresh_attendees

        return data

# ---------- ZOOM CLASS ADMISSION ----------
class ZoomClassAdmissionSerializer(serializers.ModelSerializer):
    student_name = serializers.CharField(
        source='student.full_name',
        read_only=True
    )
    student_username = serializers.CharField(
        source='student.username',
        read_only=True
    )

    class Meta:
        model = ZoomClassAdmission
        fields = [
            'id',
            'session',
            'student',
            'student_name',
            'student_username',
            'status',
            'requested_at',
            'decided_at',
            'decided_by',
        ]
        read_only_fields = fields

# ---------- EXAM MONITORING EVENT ----------
class ExamMonitoringEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = ExamMonitoringEvent
        fields = '__all__'
        read_only_fields = ['id', 'timestamp', 'reviewed_by', 'review_status', 'is_resolved', 'instructor_notes', 'requires_review']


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


# ---------- NOTIFICATION READ ----------
class NotificationReadSerializer(serializers.ModelSerializer):
    class Meta:
        model = NotificationRead
        fields = '__all__'
        read_only_fields = ['id', 'read_at']