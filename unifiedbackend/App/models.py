from decimal import Decimal
import uuid
from django.db import models
from django.core.validators import MinValueValidator
from django.contrib.auth.models import AbstractUser
from django.utils import timezone


# ---------- USER ----------
class User(AbstractUser):
    ROLE_CHOICES = (
        ('STUDENT', 'Student'),
        ('INSTRUCTOR', 'Instructor'),
        ('REGISTRAR', 'Registrar'),
        ('DEPARTMENT_HEAD', 'Department Head'),
        ('IT_ADMIN', 'IT System Administrator'),
        ('ADMIN', 'Admin'),
        ('DEAN', 'Dean'),
        ('AUDITOR', 'Auditor'),
        ('TEACHER', 'Teacher'),
        ('LIBRARY_STAFF', 'Library Staff'),
        ('FINANCE_OFFICER', 'Finance Officer'),
        ('MATERIAL_MANAGER', 'Material Manager'),  # ✅ ADDED FOR MMS
        ('STOREKEEPER', 'Storekeeper'),
        ('PROCUREMENT_FINANCE', 'Procurement & Finance'),
        ('SAFETY_OFFICER', 'Safety Officer'),
        ('SECURITY_GUARD', 'Security Guard'),
    )

    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default='STUDENT')
    is_active = models.BooleanField(default=True)
    is_active_registrar = models.BooleanField(default=False)

    avatar_url = models.TextField(blank=True, null=True)
    avatar_updated_at = models.DateTimeField(blank=True, null=True)

    phone_number = models.CharField(max_length=20, blank=True, null=True)

    # Role-specific fields
    student_id = models.CharField(max_length=20, blank=True, null=True, unique=True)
    academic_year = models.IntegerField(blank=True, null=True)
    semester = models.IntegerField(blank=True, null=True)
    semester_registration_locked = models.BooleanField(default=False)
    locked_academic_year = models.PositiveIntegerField(blank=True, null=True)
    locked_semester = models.PositiveSmallIntegerField(blank=True, null=True)
    program = models.CharField(max_length=100, blank=True, null=True)
    gpa = models.FloatField(blank=True, null=True)
    cgpa = models.FloatField(blank=True, null=True)
    outstanding_fees = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    cost_sharing_balance = models.DecimalField(max_digits=12, decimal_places=2, default=0)

    instructor_id = models.CharField(max_length=20, blank=True, null=True, unique=True)
    department = models.CharField(max_length=100, blank=True, null=True)
    mmsUnit = models.ForeignKey(
        'MMSDepartment', on_delete=models.SET_NULL, blank=True, null=True,
        related_name='assigned_users'
    )
    mmsAllowedCategories = models.ManyToManyField(
        'MMSItemCategory', blank=True, related_name='assigned_users'
    )
    specialization = models.CharField(max_length=100, blank=True, null=True)
    office_hours = models.CharField(max_length=100, blank=True, null=True)

    staff_id = models.CharField(max_length=20, blank=True, null=True, unique=True)
    library_section = models.CharField(max_length=100, blank=True, null=True)
    officer_id = models.CharField(max_length=20, blank=True, null=True, unique=True)

    bio = models.TextField(blank=True, null=True)

    @property
    def full_name(self):
        """Return the user's full name."""
        return f"{self.first_name} {self.last_name}".strip()

    def __str__(self):
        return f"{self.full_name} ({self.role})"


# ---------- COURSE ----------
class Course(models.Model):
    course_code = models.CharField(max_length=20, unique=True)
    course_title = models.CharField(max_length=200)
    credit_hours = models.IntegerField()
    description = models.TextField()
    department = models.CharField(max_length=100)
    instructor = models.ForeignKey(User, on_delete=models.CASCADE, related_name='courses_taught',
                                   limit_choices_to={'role__in': ['INSTRUCTOR']})
    semester = models.CharField(max_length=10)
    academic_year = models.IntegerField()
    capacity = models.IntegerField(default=40)
    enrolled_students_count = models.IntegerField(default=0)
    prerequisites = models.JSONField(default=list)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.course_code} - {self.course_title}"


class CourseSchedule(models.Model):
    DAY_CHOICES = (
        ('MONDAY', 'Monday'),
        ('TUESDAY', 'Tuesday'),
        ('WEDNESDAY', 'Wednesday'),
        ('THURSDAY', 'Thursday'),
        ('FRIDAY', 'Friday'),
        ('SATURDAY', 'Saturday'),
        ('SUNDAY', 'Sunday'),
    )
    SEMESTER_CHOICES = (
        (1, 'Semester 1'),
        (2, 'Semester 2'),
    )

    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='schedule_entries')
    room = models.CharField(max_length=100)
    day_of_week = models.CharField(max_length=10, choices=DAY_CHOICES)
    start_time = models.TimeField()
    end_time = models.TimeField()
    academic_year = models.PositiveIntegerField()
    semester = models.PositiveSmallIntegerField(choices=SEMESTER_CHOICES)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ('day_of_week', 'start_time', 'course__course_code')

    def __str__(self):
        return f"{self.course.course_code} · {self.day_of_week} {self.start_time}-{self.end_time}"


# ---------- COURSE MATERIAL ----------
class CourseMaterial(models.Model):
    FILE_TYPE_CHOICES = (
        ('PDF', 'PDF'),
        ('Video', 'Video'),
        ('Document', 'Document'),
        ('Slide', 'Slide'),
    )

    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='materials')
    title = models.CharField(max_length=200)
    file_type = models.CharField(max_length=20, choices=FILE_TYPE_CHOICES)
    file_url = models.URLField(max_length=500, blank=True, null=True)
    description = models.TextField()
    uploaded_at = models.DateTimeField(auto_now_add=True)

    file_name = models.CharField(max_length=255, blank=True, null=True)
    file_size = models.CharField(max_length=50, blank=True, null=True)
    file_data = models.TextField(blank=True, null=True)  # base64 Data URL
    chapter_week = models.CharField(max_length=100, blank=True, null=True)
    instructor_name = models.CharField(max_length=100, blank=True, null=True)

    def __str__(self):
        return self.title


# ---------- ANNOUNCEMENT ----------
class Announcement(models.Model):
    TARGET_ROLE_CHOICES = (
        ('ALL', 'All authenticated users'),
        ('STUDENT', 'Students'),
        ('INSTRUCTOR', 'Instructors'),
        ('DEPARTMENT_HEAD', 'Department Heads'),
    )

    course = models.ForeignKey(
        Course,
        on_delete=models.CASCADE,
        related_name='announcements',
        null=True,
        blank=True,
    )
    course_title = models.CharField(max_length=200, blank=True)
    title = models.CharField(max_length=200)
    content = models.TextField()
    posted_by = models.CharField(max_length=100)
    posted_at = models.DateTimeField(auto_now_add=True)
    target_role = models.CharField(max_length=20, choices=TARGET_ROLE_CHOICES, default='ALL')
    recipient = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name='targeted_announcements',
        null=True,
        blank=True,
    )
    calendar_event = models.ForeignKey(
        'AcademicCalendarEvent',
        on_delete=models.CASCADE,
        related_name='announcements',
        null=True,
        blank=True,
    )

    def __str__(self):
        return self.title


class AcademicCalendarEvent(models.Model):
    EVENT_TYPE_CHOICES = (
        ('SEMESTER', 'Semester'),
        ('REGISTRATION', 'Registration'),
        ('EXAM', 'Examination'),
        ('HOLIDAY', 'Holiday'),
        ('OTHER', 'Other'),
    )
    SEMESTER_CHOICES = (
        (1, 'Semester 1'),
        (2, 'Semester 2'),
    )

    title = models.CharField(max_length=200)
    event_type = models.CharField(max_length=20, choices=EVENT_TYPE_CHOICES)
    start_date = models.DateField()
    end_date = models.DateField()
    academic_year = models.PositiveIntegerField()
    semester = models.PositiveSmallIntegerField(choices=SEMESTER_CHOICES)
    is_published = models.BooleanField(default=False)
    published_at = models.DateTimeField(null=True, blank=True)
    published_by = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        related_name='published_academic_calendar_events',
        null=True,
        blank=True,
        limit_choices_to={'role': 'REGISTRAR'},
    )

    class Meta:
        ordering = ('start_date', 'id')

    def __str__(self):
        return self.title


# ---------- ASSIGNMENT ----------
class Assignment(models.Model):
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='assignments')
    title = models.CharField(max_length=200)
    due_date = models.DateTimeField()
    max_score = models.IntegerField(default=100)
    description = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.title


# ---------- SUBMISSION ----------
class Submission(models.Model):
    STATUS_CHOICES = (
        ('PENDING', 'Pending'),
        ('GRADED', 'Graded'),
    )

    assignment = models.ForeignKey(Assignment, on_delete=models.CASCADE, related_name='submissions')
    assignment_title = models.CharField(max_length=200)
    course = models.ForeignKey(Course, on_delete=models.CASCADE)
    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='submissions',
                                limit_choices_to={'role': 'STUDENT'})
    student_name = models.CharField(max_length=100)
    submitted_at = models.DateTimeField(auto_now_add=True)
    file_url = models.URLField(max_length=500, blank=True, null=True)
    file_name = models.CharField(max_length=200, blank=True, null=True)
    file = models.FileField(upload_to='submissions/%Y/%m/%d/', blank=True, null=True)
    score = models.FloatField(blank=True, null=True)
    feedback = models.TextField(blank=True, null=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PENDING')

    def __str__(self):
        return f"{self.student_name} - {self.assignment_title}"


# ---------- QUESTION ----------
class Question(models.Model):
    QUESTION_TYPE_CHOICES = (
        ('MCQ', 'Multiple Choice'),
        ('TF', 'True/False'),
        ('short_answer', 'Short Answer'),
    )

    question_text = models.TextField()
    question_type = models.CharField(max_length=20, choices=QUESTION_TYPE_CHOICES)
    options = models.JSONField(default=list)
    correct_answer = models.CharField(max_length=500)
    marks = models.IntegerField(default=5)

    def __str__(self):
        return self.question_text[:50]


# ---------- EXAM ----------
class Exam(models.Model):
    STATUS_CHOICES = (
        ('DRAFT', 'Draft'),
        ('SCHEDULED', 'Scheduled'),
        ('ACTIVE', 'Active'),
        ('CLOSED', 'Closed'),
        ('GRADED', 'Graded'),
        ('ARCHIVED', 'Archived'),
    )

    CATEGORY_CHOICES = (
        ('MID_EXAM', 'Midterm Exam'),
        ('FINAL_EXAM', 'Final Exam'),
        ('QUIZ', 'Quiz'),
        ('PRACTICE', 'Practice'),
        ('TEST', 'Laboratory Test'),
        ('EXAM', 'General Exam'),
    )

    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='exams')
    course_title = models.CharField(max_length=200)
    exam_title = models.CharField(max_length=200)
    exam_date = models.DateTimeField()
    duration_minutes = models.IntegerField()
    total_marks = models.IntegerField()
    instructions = models.TextField()
    questions = models.ManyToManyField(Question, related_name='exams')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='DRAFT')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    is_pushed = models.BooleanField(default=False)
    pushed_at = models.DateTimeField(blank=True, null=True)
    created_by = models.CharField(max_length=100, blank=True, null=True)
    category = models.CharField(max_length=20, choices=CATEGORY_CHOICES, default='EXAM', blank=True)

    def __str__(self):
        return self.exam_title


# ---------- EXAM ATTEMPT ----------
class ExamAttempt(models.Model):
    STATUS_CHOICES = (
        ('IN_PROGRESS', 'In Progress'),
        ('SUBMITTED', 'Submitted'),
    )

    exam = models.ForeignKey(Exam, on_delete=models.CASCADE, related_name='attempts')
    exam_title = models.CharField(max_length=200)
    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='exam_attempts',
                                limit_choices_to={'role': 'STUDENT'})
    student_name = models.CharField(max_length=100)
    answers = models.JSONField(default=dict)
    score = models.FloatField(blank=True, null=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='IN_PROGRESS')
    started_at = models.DateTimeField(auto_now_add=True)
    submitted_at = models.DateTimeField(blank=True, null=True)

    def __str__(self):
        return f"{self.student_name} - {self.exam_title}"


# ---------- GRADE ----------
class Grade(models.Model):
    STATUS_CHOICES = (
        ('CALCULATED', 'Calculated'),
        ('SUBMITTED', 'Submitted'),
        ('APPROVED', 'Approved'),
        ('RETURNED', 'Returned'),
    )

    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='grades',
                                limit_choices_to={'role': 'STUDENT'})
    student_name = models.CharField(max_length=100)
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='grades')
    course_title = models.CharField(max_length=200)
    course_code = models.CharField(max_length=20)
    credit_hours = models.IntegerField()
    continuous_assessment_score = models.FloatField(default=0)
    mid_exam_score = models.FloatField(default=0)
    final_exam_score = models.FloatField(default=0)
    total_grade = models.FloatField(default=0)
    letter_grade = models.CharField(max_length=2, blank=True)
    grade_point = models.FloatField(default=0)
    semester = models.CharField(max_length=10)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='CALCULATED')
    comments = models.TextField(blank=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        if self.total_grade >= 90:
            self.letter_grade = 'A'
            self.grade_point = 4.0
        elif self.total_grade >= 80:
            self.letter_grade = 'B'
            self.grade_point = 3.0
        elif self.total_grade >= 70:
            self.letter_grade = 'C'
            self.grade_point = 2.0
        elif self.total_grade >= 60:
            self.letter_grade = 'D'
            self.grade_point = 1.0
        else:
            self.letter_grade = 'F'
            self.grade_point = 0.0
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.student_name} - {self.course_code}"


# ---------- TRANSCRIPT ----------
class Transcript(models.Model):
    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='transcripts',
                                limit_choices_to={'role': 'STUDENT'})
    student_name = models.CharField(max_length=100, blank=True)
    generated_date = models.DateTimeField(auto_now_add=True)
    cgpa = models.FloatField(default=0.0)
    total_credits = models.IntegerField(default=0)
    verification_code = models.CharField(max_length=50, unique=True, blank=True)
    document_hash = models.CharField(max_length=64, blank=True, default='')
    issued_by = models.CharField(max_length=120, blank=True, default='')
    grades = models.ManyToManyField(Grade, related_name='transcripts', blank=True)
    is_approved = models.BooleanField(default=False)

    def save(self, *args, **kwargs):
        if not self.verification_code:
            self.verification_code = f"MAU-{uuid.uuid4().hex[:10].upper()}"
        if not self.student_name and self.student_id:
            self.student_name = self.student.full_name or self.student.username
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.student_name} - {self.verification_code}"


# ---------- ATTENDANCE RECORD ----------
class AttendanceRecord(models.Model):
    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='attendance',
                                limit_choices_to={'role': 'STUDENT'})
    student_name = models.CharField(max_length=100)
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='attendance')
    course_code = models.CharField(max_length=20)
    total_sessions = models.IntegerField(default=0)
    attended_sessions = models.IntegerField(default=0)
    attendance_percentage = models.FloatField(default=0)
    last_updated = models.DateTimeField(auto_now=True)
    meets_minimum = models.BooleanField(default=False)

    def save(self, *args, **kwargs):
        if self.total_sessions > 0:
            self.attendance_percentage = (self.attended_sessions / self.total_sessions) * 100
            self.meets_minimum = self.attendance_percentage >= 80
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.student_name} - {self.course_code}"


# ---------- LIVE ATTENDANCE SESSION ----------
class AttendanceSession(models.Model):
    STATUS_CHOICES = (
        ('OPEN', 'Open'),
        ('CLOSED', 'Closed'),
        ('CANCELLED', 'Cancelled'),
    )

    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='attendance_sessions')
    course_code = models.CharField(max_length=20)
    course_title = models.CharField(max_length=200)

    instructor = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name='attendance_sessions_led',
        limit_choices_to={'role__in': ['INSTRUCTOR', 'DEPARTMENT_HEAD']},
    )
    instructor_name = models.CharField(max_length=100)

    title = models.CharField(max_length=200, default='Class Session')
    topic = models.TextField(blank=True, null=True)
    location = models.CharField(max_length=100, blank=True, null=True)

    session_date = models.DateField(default=timezone.localdate)
    started_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    ended_at = models.DateTimeField(blank=True, null=True)

    check_in_code = models.CharField(max_length=8, db_index=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='OPEN')

    late_after_minutes = models.IntegerField(default=10)
    totals_applied = models.BooleanField(default=False)

    class Meta:
        ordering = ['-started_at']

    @property
    def is_expired(self):
        return timezone.now() > self.expires_at

    def __str__(self):
        return f"{self.course_code} - {self.title} ({self.status})"


# ---------- ATTENDANCE CHECK-IN ----------
class AttendanceCheckIn(models.Model):
    STATUS_CHOICES = (
        ('PRESENT', 'Present'),
        ('LATE', 'Late'),
    )

    session = models.ForeignKey(AttendanceSession, on_delete=models.CASCADE, related_name='check_ins')
    student = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name='attendance_check_ins',
        limit_choices_to={'role': 'STUDENT'},
    )
    student_name = models.CharField(max_length=100)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PRESENT')
    method = models.CharField(max_length=20, default='CODE')
    checked_in_at = models.DateTimeField(auto_now_add=True)
    ip_address = models.GenericIPAddressField(blank=True, null=True)

    class Meta:
        ordering = ['-checked_in_at']
        unique_together = ('session', 'student')

    def __str__(self):
        return f"{self.student_name} - {self.session.course_code} ({self.status})"


# ---------- INSTRUCTOR EVALUATION ----------
class InstructorEvaluation(models.Model):
    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='evaluations',
                                limit_choices_to={'role': 'STUDENT'})
    instructor = models.ForeignKey(User, on_delete=models.CASCADE, related_name='evaluations_received',
                                   limit_choices_to={'role': 'INSTRUCTOR'})
    instructor_name = models.CharField(max_length=100)
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='evaluations')
    course_code = models.CharField(max_length=20)
    clarity = models.IntegerField(default=0)
    punctuality = models.IntegerField(default=0)
    helpfulness = models.IntegerField(default=0)
    assessment_fairness = models.IntegerField(default=0)
    overall_rating = models.FloatField(default=0)
    comments = models.TextField(blank=True, null=True)
    semester = models.CharField(max_length=10)
    submitted_at = models.DateTimeField(auto_now_add=True)

    def save(self, *args, **kwargs):
        self.overall_rating = (self.clarity + self.punctuality + self.helpfulness + self.assessment_fairness) / 4
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.student.username} -> {self.instructor_name}"


# ---------- COURSE OUTLINE ----------
class CourseOutlineForm(models.Model):
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='outlines')
    course_code = models.CharField(max_length=20)
    course_title = models.CharField(max_length=200)
    department = models.CharField(max_length=100)
    syllabus = models.TextField()
    learning_objectives = models.JSONField(default=list)
    weekly_schedule = models.JSONField(default=list)
    continuous_assessment = models.IntegerField(default=50)
    mid_exam = models.IntegerField(default=20)
    final_exam = models.IntegerField(default=30)
    approved_by_dept_head = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.course_code} - Outline"


# ---------- LIBRARY RESOURCE ----------
class LibraryResource(models.Model):
    CATEGORY_CHOICES = (
        ('Computer Science', 'Computer Science'),
        ('Software Engineering', 'Software Engineering'),
        ('Mathematics', 'Mathematics'),
        ('General Engineering', 'General Engineering'),
        ('National Curriculum', 'National Curriculum'),
    )
    RESOURCE_TYPE_CHOICES = (
        ('BOOK', 'Book'),
        ('VIDEO', 'Video'),
        ('AUDIO', 'Audio'),
        ('ARTICLE', 'Article'),
        ('LECTURE_NOTE', 'Lecture Note'),
    )
    ACCESS_LEVEL_CHOICES = (
        ('PUBLIC', 'Public'),
        ('STUDENTS_ONLY', 'Students Only'),
        ('FACULTY_ONLY', 'Faculty Only'),
    )

    title = models.CharField(max_length=200)
    author = models.CharField(max_length=100)
    isbn = models.CharField(max_length=20, blank=True, null=True)
    category = models.CharField(max_length=50, choices=CATEGORY_CHOICES)
    resource_type = models.CharField(max_length=20, choices=RESOURCE_TYPE_CHOICES)
    file_url = models.URLField(max_length=500, blank=True, null=True)
    file = models.FileField(upload_to='library_resources/%Y/%m/%d/', blank=True, null=True)
    file_size = models.CharField(max_length=50)
    downloads_count = models.IntegerField(default=0)
    access_level = models.CharField(max_length=20, choices=ACCESS_LEVEL_CHOICES, default='PUBLIC')
    uploaded_by = models.CharField(max_length=100)
    uploaded_at = models.DateTimeField(auto_now_add=True)
    description = models.TextField()

    def __str__(self):
        return f"{self.title} - {self.author}"


# ---------- PAYMENT TRANSACTION ----------
class PaymentTransaction(models.Model):
    PAYMENT_METHOD_CHOICES = (
        ('TELEBIRR', 'Telebirr'),
        ('CBE_BIRR', 'CBE Birr'),
        ('AWASH_BANK', 'Awash Bank'),
        ('BANK_TRANSFER', 'Bank Transfer'),
    )
    PAYMENT_TYPE_CHOICES = (
        ('TUITION', 'Tuition'),
        ('COST_SHARING', 'Cost Sharing'),
        ('DORMITORY', 'Dormitory'),
        ('ID_CARD', 'ID Card'),
        ('REGISTRATION', 'Registration'),
    )
    STATUS_CHOICES = (
        ('VERIFIED', 'Verified'),
        ('PENDING', 'Pending'),
        ('REJECTED', 'Rejected'),
    )

    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='payments',
                                limit_choices_to={'role': 'STUDENT'})
    student_name = models.CharField(max_length=100)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    payment_method = models.CharField(max_length=20, choices=PAYMENT_METHOD_CHOICES)
    payment_type = models.CharField(max_length=20, choices=PAYMENT_TYPE_CHOICES)
    reference_number = models.CharField(max_length=50, unique=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PENDING')
    receipt_number = models.CharField(max_length=50, blank=True, null=True)
    timestamp = models.DateTimeField(auto_now_add=True)
    verified_by = models.CharField(max_length=100, blank=True, null=True)

    def __str__(self):
        return f"{self.student_name} - {self.amount} ETB"


# ---------- MANUAL PAYMENT SUBMISSION ----------
class ManualPayment(models.Model):
    FEE_TYPE_CHOICES = (
        ('Course Fee', 'Course Fee'),
        ('Due Date Fee', 'Due Date Fee'),
        ('Lost ID Card', 'Lost ID Card'),
        ('Other', 'Other'),
    )
    STATUS_CHOICES = (
        ('Pending', 'Pending'),
        ('Approved', 'Approved'),
        ('Rejected', 'Rejected'),
    )

    student = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name='manual_payments',
        limit_choices_to={'role': 'STUDENT'},
    )
    fee_type = models.CharField(max_length=30, choices=FEE_TYPE_CHOICES)
    amount = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        validators=[MinValueValidator(Decimal('0.01'))],
    )
    transaction_reference = models.CharField(max_length=100)
    receipt = models.FileField(upload_to='manual_payment_receipts/%Y/%m/%d/')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='Pending')
    rejection_reason = models.TextField(blank=True, null=True)
    reviewed_by = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        related_name='manual_payments_reviewed',
        limit_choices_to={'role': 'FINANCE_OFFICER'},
        null=True,
        blank=True,
    )
    reviewed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.student.full_name} - {self.amount} ETB ({self.status})"


# ---------- SCHOLARSHIP ----------
class Scholarship(models.Model):
    SCHOLARSHIP_TYPE_CHOICES = (
        ('MERIT_BASED', 'Merit Based'),
        ('NEED_BASED', 'Need Based'),
        ('MOE_SPECIAL_GRANT', 'MoE Special Grant'),
        ('FEMALE_INCENTIVE', 'Female Engineering Incentive'),
    )
    STATUS_CHOICES = (
        ('ISSUED', 'Issued'),
        ('APPLIED', 'Applied'),
    )

    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='scholarships',
                                limit_choices_to={'role': 'STUDENT'})
    student_name = models.CharField(max_length=100)
    scholarship_type = models.CharField(max_length=30, choices=SCHOLARSHIP_TYPE_CHOICES)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    semester = models.CharField(max_length=20)
    academic_year = models.IntegerField()
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='APPLIED')
    issued_date = models.DateField(blank=True, null=True)

    def __str__(self):
        return f"{self.student_name} - {self.scholarship_type}"


# ---------- MOE ADMISSION RECORD ----------
class MoEAdmissionRecord(models.Model):
    GENDER_CHOICES = (
        ('M', 'Male'),
        ('F', 'Female'),
    )
    STATUS_CHOICES = (
        ('ADMITTED', 'Admitted'),
        ('VERIFIED', 'Verified'),
        ('REGISTERED', 'Registered'),
    )

    national_exam_roll = models.CharField(max_length=20, unique=True)
    full_name = models.CharField(max_length=100)
    gender = models.CharField(max_length=1, choices=GENDER_CHOICES)
    department_assigned = models.CharField(max_length=100)
    national_exam_score = models.IntegerField()
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='ADMITTED')
    batch_year = models.IntegerField()
    fayda_national_id = models.CharField(max_length=50, unique=True)

    def __str__(self):
        return f"{self.full_name} - {self.national_exam_roll}"


# ---------- CERTIFICATE RECORD ----------
class CertificateRecord(models.Model):
    CERTIFICATE_TYPE_CHOICES = (
        ('COMPLETION', 'Completion'),
        ('ENROLLMENT', 'Enrollment'),
        ('DEAN_HONOR_ROLL', 'Dean Honor Roll'),
        ('DEGREE_ATTESTATION', 'Degree Attestation'),
    )

    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='certificates',
                                limit_choices_to={'role': 'STUDENT'})
    student_name = models.CharField(max_length=100)
    certificate_type = models.CharField(max_length=30, choices=CERTIFICATE_TYPE_CHOICES)
    issue_date = models.DateField(auto_now_add=True)
    verification_code = models.CharField(max_length=50, unique=True)
    program = models.CharField(max_length=100)
    is_issued = models.BooleanField(default=False)

    def __str__(self):
        return f"{self.student_name} - {self.certificate_type}"


# ---------- AUDIT LOG ----------
class AuditLog(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='audit_logs')
    user_name = models.CharField(max_length=100)
    user_role = models.CharField(max_length=50)
    action = models.CharField(max_length=100)
    entity_type = models.CharField(max_length=50)
    entity_id = models.CharField(max_length=50)
    timestamp = models.DateTimeField(auto_now_add=True)
    ip_address = models.GenericIPAddressField(blank=True, null=True)
    description = models.TextField()

    def __str__(self):
        return f"{self.user_name} - {self.action}"


class RegistrationSlip(models.Model):
    STATUS_CHOICES = (
        ('draft', 'Draft'),
        ('submitted_to_student', 'Submitted to student'),
        ('submitted_to_registrar', 'Submitted to registrar'),
        ('approved', 'Approved'),
        ('rejected', 'Rejected'),
    )

    student = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name='registration_slips',
        limit_choices_to={'role': 'STUDENT'},
    )
    dept_head = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name='registration_slips_created',
        limit_choices_to={'role': 'DEPARTMENT_HEAD'},
    )
    academic_year = models.PositiveIntegerField()
    semester = models.PositiveSmallIntegerField()
    items = models.JSONField(default=list)
    total_credits = models.PositiveSmallIntegerField(default=0)
    status = models.CharField(max_length=32, choices=STATUS_CHOICES, default='draft')
    rejection_reason = models.TextField(blank=True)
    reviewed_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='registration_slips_reviewed',
        limit_choices_to={'role': 'REGISTRAR'},
    )
    reviewed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"Registration slip {self.pk} for {self.student}"


# ---------- SYSTEM SETTINGS ----------
class SystemSettings(models.Model):
    semester_start = models.DateField()
    semester_end = models.DateField()
    registration_deadline = models.DateField()
    exam_start = models.DateField()
    exam_end = models.DateField()
    grade_a_threshold = models.IntegerField(default=90)
    grade_b_threshold = models.IntegerField(default=80)
    grade_c_threshold = models.IntegerField(default=70)
    grade_d_threshold = models.IntegerField(default=60)
    academic_year_frozen = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"System Settings - {self.semester_start}"


# ---------- STUDENT CLEARANCE ----------
class StudentClearance(models.Model):
    REASON_CHOICES = (
        ('GRADUATION', 'Graduation'),
        ('END_OF_YEAR', 'End of Year'),
        ('WITHDRAWAL', 'Withdrawal'),
        ('TRANSFER', 'Transfer'),
    )
    OVERALL_STATUS_CHOICES = (
        ('IN_PROGRESS', 'In Progress'),
        ('APPROVED', 'Approved'),
        ('BLOCKED', 'Blocked'),
    )

    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='clearances',
                                limit_choices_to={'role': 'STUDENT'})
    student_name = models.CharField(max_length=100)
    program = models.CharField(max_length=100)
    academic_year = models.IntegerField()
    reason = models.CharField(max_length=20, choices=REASON_CHOICES)
    initiated_date = models.DateTimeField(auto_now_add=True)
    overall_status = models.CharField(max_length=20, choices=OVERALL_STATUS_CHOICES, default='IN_PROGRESS')
    digital_stamp_hash = models.CharField(max_length=100, blank=True, null=True)
    stages = models.JSONField(default=list)

    def __str__(self):
        return f"{self.student_name} - {self.reason}"


# ---------- FACILITY ----------
class Facility(models.Model):
    CAMPUS_CHOICES = (
        ('Tulu Awulia (Main)', 'Tulu Awulia (Main)'),
        ('Masha Campus', 'Masha Campus'),
    )
    ROOM_TYPE_CHOICES = (
        ('LAB', 'Lab'),
        ('AUDITORIUM', 'Auditorium'),
        ('SEMINAR_ROOM', 'Seminar Room'),
        ('LECTURE_HALL', 'Lecture Hall'),
        ('LIBRARY_CUBICLE', 'Library Cubicle'),
        ('CONFERENCE_ROOM', 'Conference Room'),
        ('MEETING_ROOM', 'Meeting Room'),
    )
    facility_code = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=100)
    campus = models.CharField(max_length=50, choices=CAMPUS_CHOICES)
    building = models.CharField(max_length=100, blank=True)
    room_number = models.CharField(max_length=20, blank=True)
    facility_type = models.CharField(max_length=20, choices=ROOM_TYPE_CHOICES)
    capacity = models.PositiveIntegerField(default=0)
    floor_number = models.PositiveSmallIntegerField(null=True, blank=True)
    apparatus = models.JSONField(default=list, blank=True)
    is_active = models.BooleanField(default=True)
    maintenance_until = models.DateTimeField(null=True, blank=True)
    maintenance_reason = models.CharField(max_length=255, blank=True)
    department = models.CharField(max_length=100, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['facility_code']

    def __str__(self):
        return f'{self.facility_code} - {self.name}'


# ---------- FACILITY BOOKING ----------
class FacilityBooking(models.Model):
    STATUS_CHOICES = (
        ('PENDING', 'Pending'),
        ('APPROVED', 'Approved'),
        ('REJECTED', 'Rejected'),
        ('CANCELLED', 'Cancelled'),
        ('COMPLETED', 'Completed'),
    )
    facility = models.ForeignKey(Facility, on_delete=models.PROTECT, related_name='bookings', null=True, blank=True)
    requested_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name='facility_bookings_requested',
                                     null=True, blank=True)
    approved_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True,
                                    related_name='facility_bookings_approved')
    department = models.CharField(max_length=100, blank=True)
    date = models.DateField()
    start_time = models.TimeField()
    end_time = models.TimeField()
    purpose = models.TextField()
    expected_attendees = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PENDING')
    rejection_reason = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    approved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.facility.facility_code} on {self.date} ({self.status})'


# ---------- CAMPUS ALERT ----------
class CampusAlert(models.Model):
    CATEGORY_CHOICES = (
        ('ACADEMIC', 'Academic'),
        ('EMERGENCY', 'Emergency'),
        ('WEATHER', 'Weather'),
        ('FACILITY', 'Facility'),
        ('FINANCE', 'Finance'),
    )
    SEVERITY_CHOICES = (
        ('INFO', 'Info'),
        ('WARNING', 'Warning'),
        ('CRITICAL', 'Critical'),
    )
    TARGET_CHOICES = (
        ('ALL', 'All'),
        ('STUDENTS', 'Students'),
        ('FACULTY', 'Faculty'),
        ('STAFF', 'Staff'),
    )

    title = models.CharField(max_length=200)
    message = models.TextField()
    category = models.CharField(max_length=20, choices=CATEGORY_CHOICES)
    severity = models.CharField(max_length=20, choices=SEVERITY_CHOICES, default='INFO')
    target_audience = models.CharField(max_length=20, choices=TARGET_CHOICES, default='ALL')
    sender_name = models.CharField(max_length=100)
    timestamp = models.DateTimeField(auto_now_add=True)
    active_until = models.DateTimeField()
    channels_sent = models.JSONField(default=list)

    def __str__(self):
        return self.title


# ---------- CAMPUS MEDIA POST ----------
class CampusMediaPost(models.Model):
    CATEGORY_CHOICES = (
        ('CAMPUS_NEWS', 'Campus News'),
        ('RESEARCH_INNOVATION', 'Research Innovation'),
        ('GRADUATION_CEREMONY', 'Graduation Ceremony'),
        ('TECH_EXPO', 'Tech Expo'),
        ('PRESIDENTIAL_ADDRESS', 'Presidential Address'),
        ('STUDENT_LIFE', 'Student Life'),
    )

    title = models.CharField(max_length=200)
    description = models.TextField()
    category = models.CharField(max_length=30, choices=CATEGORY_CHOICES)

    video_file = models.FileField(upload_to='videos/%Y/%m/%d/', blank=True, null=True)
    video_url = models.URLField(max_length=500, blank=True, null=True)

    thumbnail_url = models.URLField(max_length=500, blank=True, null=True)
    posted_by = models.CharField(max_length=100)
    author_role = models.CharField(max_length=50)
    posted_at = models.DateTimeField(auto_now_add=True)
    duration = models.CharField(max_length=20, blank=True, null=True)
    views_count = models.IntegerField(default=0)
    likes_count = models.IntegerField(default=0)
    featured = models.BooleanField(default=False)
    tags = models.JSONField(default=list)

    def __str__(self):
        return self.title

    @property
    def video_source(self):
        if self.video_file:
            return self.video_file.url
        return self.video_url


# ---------- ZOOM CLASS SESSION ----------
class ZoomClassSession(models.Model):
    STATUS_CHOICES = (
        ('UPCOMING', 'Upcoming'),
        ('LIVE', 'Live'),
        ('COMPLETED', 'Completed'),
        ('CANCELLED', 'Cancelled'),
    )

    course = models.ForeignKey(
        Course,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='zoom_sessions',
    )
    course_code = models.CharField(max_length=20)
    course_title = models.CharField(max_length=200)
    title = models.CharField(max_length=200)
    topic = models.TextField(blank=True, null=True)

    instructor = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name='zoom_sessions_taught',
        limit_choices_to={'role__in': ['INSTRUCTOR', 'DEPARTMENT_HEAD']},
    )
    instructor_name = models.CharField(max_length=100)

    start_time = models.DateTimeField()
    duration_minutes = models.IntegerField(default=60)

    meeting_id = models.CharField(max_length=50)
    passcode = models.CharField(max_length=50, blank=True, null=True)
    join_url = models.URLField(max_length=500)
    host_url = models.URLField(max_length=500, blank=True, null=True)

    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='UPCOMING')

    lecture_notes = models.TextField(blank=True, null=True)
    recording_url = models.URLField(max_length=500, blank=True, null=True)
    recording_duration = models.CharField(max_length=20, blank=True, null=True)

    active_attendees = models.JSONField(default=list, blank=True)
    chat_messages = models.JSONField(default=list, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-start_time']

    def __str__(self):
        return f"{self.course_code} - {self.title}"


# ---------- EXAM MONITORING EVENT ----------
class ExamMonitoringEvent(models.Model):
    EVENT_TYPES = (
        ('NO_FACE', 'No face detected'),
        ('MULTIPLE_FACES', 'Multiple faces detected'),
        ('CAMERA_DISCONNECTED', 'Camera disconnected'),
        ('CAMERA_UNAVAILABLE', 'Camera permission denied or unavailable'),
        ('MONITORING_READY', 'Camera and monitoring ready'),
        ('NOISE_DETECTED', 'Loud noise or speaking detected'),
    )

    attempt = models.ForeignKey(ExamAttempt, on_delete=models.CASCADE, related_name='monitoring_events')
    event_type = models.CharField(max_length=50, choices=EVENT_TYPES)
    timestamp = models.DateTimeField(auto_now_add=True)
    details = models.TextField(blank=True, null=True)

    duration_seconds = models.IntegerField(default=0)
    is_resolved = models.BooleanField(default=False)
    requires_review = models.BooleanField(default=False)
    review_status = models.CharField(
        max_length=20,
        choices=(('PENDING', 'Pending'), ('APPROVED', 'Approved'), ('DISMISSED', 'Dismissed')),
        default='PENDING'
    )
    instructor_notes = models.TextField(blank=True, null=True)
    reviewed_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True,
                                    related_name='reviewed_events')

    class Meta:
        ordering = ['-timestamp']

    def __str__(self):
        return f"{self.event_type} - Attempt {self.attempt.id}"


# ---------- EXAM MONITORING SETTINGS ----------
class ExamMonitoringSetting(models.Model):
    exam = models.OneToOneField(Exam, on_delete=models.CASCADE, related_name='monitoring_setting')

    webcam_required = models.BooleanField(default=True)
    detect_multiple_faces = models.BooleanField(default=True)
    detect_face_visibility = models.BooleanField(default=True)
    progressive_blur_enabled = models.BooleanField(default=True)

    face_missing_grace_period = models.IntegerField(default=5, help_text="Seconds before showing a warning")
    persistent_issue_threshold = models.IntegerField(default=15, help_text="Seconds before blurring the screen")
    blur_duration = models.IntegerField(default=10, help_text="How long the screen stays blurred after resolution")

    require_review_for_multiple_faces = models.BooleanField(default=True)

    def __str__(self):
        return f"Settings for {self.exam.exam_title}"


# ---------- FACE VERIFICATION TOKEN ----------
class FaceVerificationToken(models.Model):
    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='verification_tokens')
    exam = models.ForeignKey(Exam, on_delete=models.CASCADE, related_name='verification_tokens')
    token = models.CharField(max_length=100, unique=True)
    is_used = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()

    def __str__(self):
        return f"Token for {self.student.username} - {self.exam.exam_title}"


# ---------- PASSWORD RESET OTP ----------
class PasswordResetOTP(models.Model):
    email = models.EmailField()
    otp_code = models.CharField(max_length=6)
    created_at = models.DateTimeField(auto_now_add=True)

    def is_expired(self):
        from datetime import timedelta
        return timezone.now() > self.created_at + timedelta(minutes=10)

    def __str__(self):
        return f"{self.email} - {self.otp_code}"


# ---------- DORMITORY MANAGEMENT ----------
class DormBlock(models.Model):
    GENDER_CHOICES = (
        ('M', 'Male'),
        ('F', 'Female'),
    )

    block_name = models.CharField(max_length=20, unique=True)
    gender_type = models.CharField(max_length=1, choices=GENDER_CHOICES)
    total_rooms = models.IntegerField(default=0)

    class Meta:
        ordering = ['block_name']

    def __str__(self):
        return f"{self.block_name}"


# ---------- DORM ROOM ----------
class DormRoom(models.Model):
    block = models.ForeignKey(DormBlock, on_delete=models.CASCADE, related_name='rooms')
    room_number = models.CharField(max_length=20)
    capacity = models.IntegerField(default=4)
    current_occupants_count = models.IntegerField(default=0)
    is_available = models.BooleanField(default=True)

    class Meta:
        ordering = ['block__block_name', 'room_number']
        constraints = [
            models.UniqueConstraint(fields=['block', 'room_number'], name='unique_dorm_room'),
        ]

    @property
    def available_beds(self):
        return max(0, self.capacity - self.current_occupants_count)

    def sync_availability(self, save=True):
        available = self.current_occupants_count < self.capacity
        if self.is_available != available:
            self.is_available = available
            if save and self.pk:
                super(DormRoom, self).save(update_fields=['is_available'])
        return self.is_available

    def __str__(self):
        return f"{self.block.block_name} - {self.room_number}"


# ---------- DORM ASSIGNMENT ----------
class DormAssignment(models.Model):
    STATUS_CHOICES = (
        ('ACTIVE', 'Active'),
        ('TERMINATED', 'Terminated'),
    )

    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='dorm_assignments',
                                limit_choices_to={'role': 'STUDENT'})
    student_name = models.CharField(max_length=100)
    room = models.ForeignKey(DormRoom, on_delete=models.CASCADE, related_name='dorm_assignments')
    assigned_date = models.DateField()
    academic_year = models.CharField(max_length=20, blank=True, null=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='ACTIVE')

    def clean(self):
        super().clean()
        if self.status != 'ACTIVE' or not self.room_id:
            return
        active = (
            DormAssignment.objects
            .filter(room_id=self.room_id, status='ACTIVE')
            .exclude(pk=self.pk)
            .count()
        )
        if active >= self.room.capacity:
            from django.core.exceptions import ValidationError
            raise ValidationError({'room': 'This room is already full.'})

    @staticmethod
    def recount_room(room_id):
        if not room_id:
            return
        room = DormRoom.objects.filter(pk=room_id).first()
        if room is None:
            return
        active = DormAssignment.objects.filter(room_id=room_id, status='ACTIVE').count()
        room.current_occupants_count = active
        room.is_available = active < room.capacity
        room.save(update_fields=['current_occupants_count', 'is_available'])

    def save(self, *args, **kwargs):
        if not self.student_name and self.student_id:
            self.student_name = self.student.full_name or self.student.username
        previous_room_id = None
        if self.pk:
            previous = (
                DormAssignment.objects.filter(pk=self.pk)
                .values('room_id')
                .first()
            )
            previous_room_id = previous['room_id'] if previous else None
        super().save(*args, **kwargs)
        self.recount_room(previous_room_id)
        self.recount_room(self.room_id)

    def delete(self, *args, **kwargs):
        room_id = self.room_id
        super().delete(*args, **kwargs)
        self.recount_room(room_id)

    def __str__(self):
        return f"{self.student_name} - {self.room.room_number}"


# ---------- DORM MAINTENANCE REQUEST ----------
class DormMaintenanceRequest(models.Model):
    STATUS_CHOICES = (
        ('PENDING', 'Pending'),
        ('IN_PROGRESS', 'In Progress'),
        ('RESOLVED', 'Resolved'),
    )

    room = models.ForeignKey(DormRoom, on_delete=models.CASCADE, related_name='maintenance_requests')
    reported_by = models.ForeignKey(User, on_delete=models.CASCADE, related_name='dorm_maintenance_requests')
    issue_description = models.TextField()
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PENDING')
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.room.room_number} - {self.status}"


# =====================================================================
# MATERIAL MANAGEMENT SYSTEM (MMS) MODELS
# =====================================================================

class MaterialInventoryItem(models.Model):
    itemCode = models.CharField(max_length=50, unique=True)
    name = models.CharField(max_length=255)
    amharicName = models.CharField(max_length=255, blank=True, null=True)
    category = models.CharField(max_length=50)
    department = models.CharField(max_length=50, default='GENERAL')
    description = models.TextField(blank=True)
    quantityInStock = models.IntegerField(default=0)
    unit = models.CharField(max_length=50)
    minThreshold = models.IntegerField(default=5)
    unitCostETB = models.FloatField(default=0.0)
    totalValueETB = models.FloatField(default=0.0)
    warehouseLocation = models.CharField(max_length=255)
    shelfBin = models.CharField(max_length=50, blank=True, null=True)
    status = models.CharField(max_length=50, default='IN_STOCK')
    lastRestocked = models.DateField(auto_now=True)
    supplier = models.CharField(max_length=255, blank=True, null=True)
    specs = models.TextField(blank=True, null=True)
    serialNumber = models.CharField(max_length=100, blank=True, null=True)
    modelNumber = models.CharField(max_length=100, blank=True, null=True)
    assetTag = models.CharField(max_length=100, blank=True, null=True)
    calibrationDueDate = models.DateField(blank=True, null=True)
    warrantyExpiry = models.DateField(blank=True, null=True)
    roomLocation = models.CharField(max_length=255, blank=True, null=True)
    expiryDate = models.DateField(blank=True, null=True)
    msdsUrl = models.URLField(blank=True, null=True)
    maxStorageQuantity = models.FloatField(blank=True, null=True)
    batchNumber = models.CharField(max_length=100, blank=True, null=True)
    storageCondition = models.CharField(max_length=100, blank=True, null=True)
    hazardClass = models.CharField(max_length=100, blank=True, null=True)
    condition = models.CharField(max_length=50, blank=True, default='GOOD')

    def save(self, *args, **kwargs):
        self.totalValueETB = self.quantityInStock * self.unitCostETB
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.itemCode} - {self.name}"


class MMSDepartment(models.Model):
    code = models.CharField(max_length=50, unique=True)
    name = models.CharField(max_length=150, unique=True)
    parent = models.CharField(max_length=150, blank=True)
    dashboardTitle = models.CharField(max_length=150, blank=True)
    isShared = models.BooleanField(default=False)
    categories = models.ManyToManyField('MMSItemCategory', blank=True, related_name='operational_units')
    isActive = models.BooleanField(default=True)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return f"{self.code} - {self.name}"


class MMSItemCategory(models.Model):
    code = models.CharField(max_length=50, unique=True)
    name = models.CharField(max_length=150, unique=True)
    isActive = models.BooleanField(default=True)
    requiresChemicalControls = models.BooleanField(default=False)
    requiresAssetControls = models.BooleanField(default=False)
    requiresExpiryTracking = models.BooleanField(default=False)
    requiresBatchTracking = models.BooleanField(default=False)
    requiresStorageCondition = models.BooleanField(default=False)
    requiresSpecification = models.BooleanField(default=False)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return f"{self.code} - {self.name}"


class MaterialRequisition(models.Model):
    requisitionNumber = models.CharField(max_length=50, unique=True)
    requesterId = models.CharField(max_length=50)
    requesterName = models.CharField(max_length=255)
    requesterRole = models.CharField(max_length=50)
    department = models.CharField(max_length=255)
    requestedDate = models.DateField(auto_now_add=True)
    urgency = models.CharField(max_length=50, default='ROUTINE')
    purpose = models.TextField()
    status = models.CharField(max_length=50, default='PENDING_APPROVAL')
    remarks = models.TextField(blank=True, null=True)
    dispatchVoucherNumber = models.CharField(max_length=50, blank=True, null=True)
    approvedBy = models.CharField(max_length=255, blank=True, null=True)
    createdBy = models.ForeignKey(
        User, on_delete=models.PROTECT, related_name='mms_requisitions_created',
        blank=True, null=True
    )
    approvedByUser = models.ForeignKey(
        User, on_delete=models.PROTECT, related_name='mms_requisitions_approved',
        blank=True, null=True
    )
    dispatchedByUser = models.ForeignKey(
        User, on_delete=models.PROTECT, related_name='mms_requisitions_dispatched',
        blank=True, null=True
    )

    def __str__(self):
        return self.requisitionNumber


class RequisitionItem(models.Model):
    requisition = models.ForeignKey(MaterialRequisition, related_name='items', on_delete=models.CASCADE)
    itemId = models.CharField(max_length=50)
    itemCode = models.CharField(max_length=50)
    itemName = models.CharField(max_length=255)
    quantityRequested = models.IntegerField()
    unit = models.CharField(max_length=50)

    def __str__(self):
        return f"{self.itemName} ({self.quantityRequested} {self.unit})"


class FixedAssetItem(models.Model):
    assetTag = models.CharField(max_length=50, unique=True)
    serialNumber = models.CharField(max_length=100, blank=True)
    name = models.CharField(max_length=255)
    category = models.CharField(max_length=50)
    model = models.CharField(max_length=100, blank=True)
    purchaseDate = models.DateField(auto_now_add=True)
    purchaseCostETB = models.FloatField()
    currentValueETB = models.FloatField()
    custodianName = models.CharField(max_length=255)
    custodianDepartment = models.CharField(max_length=255)
    location = models.CharField(max_length=255)
    condition = models.CharField(max_length=50, default='EXCELLENT')
    buildingBlock = models.CharField(max_length=50, blank=True, null=True)
    roomNumber = models.CharField(max_length=50, blank=True, null=True)

    def __str__(self):
        return f"{self.assetTag} - {self.name}"


class GoodsReceivingRecord(models.Model):
    grnNumber = models.CharField(max_length=50, unique=True)
    poNumber = models.CharField(max_length=50, blank=True)
    invoiceNumber = models.CharField(max_length=50, blank=True)
    supplierName = models.CharField(max_length=255)
    supplierTIN = models.CharField(max_length=50, blank=True, null=True)
    receivedDate = models.DateField(auto_now_add=True)
    receivedBy = models.CharField(max_length=255)
    warehouseLocation = models.CharField(max_length=255)
    totalAmountETB = models.FloatField(default=0)
    status = models.CharField(max_length=50, default='VERIFIED_STOCKED')
    notes = models.TextField(blank=True, null=True)

    def __str__(self):
        return self.grnNumber


class GoodsReceivingItem(models.Model):
    grn = models.ForeignKey(GoodsReceivingRecord, related_name='items', on_delete=models.CASCADE)
    itemId = models.CharField(max_length=50)
    itemCode = models.CharField(max_length=50)
    itemName = models.CharField(max_length=255)
    quantityReceived = models.IntegerField()
    unitCostETB = models.FloatField()
    totalCostETB = models.FloatField()

    def __str__(self):
        return f"{self.itemName} ({self.quantityReceived})"


class UniversityVendor(models.Model):
    vendorCode = models.CharField(max_length=50, unique=True)
    name = models.CharField(max_length=255)
    tradeName = models.CharField(max_length=255, blank=True, null=True)
    tinNumber = models.CharField(max_length=50)
    vatNumber = models.CharField(max_length=50, blank=True, null=True)
    contactPerson = models.CharField(max_length=255)
    email = models.EmailField()
    phone = models.CharField(max_length=50)
    address = models.TextField()
    city = models.CharField(max_length=100)
    category = models.CharField(max_length=50)
    ratingScore = models.FloatField(default=5.0)
    activeContractsCount = models.IntegerField(default=0)
    totalSuppliedValueETB = models.FloatField(default=0)
    status = models.CharField(max_length=50, default='ACTIVE')
    bankAccountDetails = models.CharField(max_length=255, blank=True, null=True)

    def __str__(self):
        return self.name


class PurchaseOrder(models.Model):
    poNumber = models.CharField(max_length=50, unique=True)
    vendorId = models.CharField(max_length=50)
    vendorName = models.CharField(max_length=255)
    vendorTIN = models.CharField(max_length=50)
    department = models.CharField(max_length=255)
    budgetCode = models.CharField(max_length=50)
    issueDate = models.DateField(auto_now_add=True)
    deliveryDeadline = models.DateField()
    subtotalETB = models.FloatField(default=0)
    vatAmountETB = models.FloatField(default=0)
    grandTotalETB = models.FloatField(default=0)
    status = models.CharField(max_length=50, default='DRAFT')
    paymentTerms = models.CharField(max_length=255)
    approvedBy = models.CharField(max_length=255, blank=True, null=True)
    grnReference = models.CharField(max_length=50, blank=True, null=True)
    notes = models.TextField(blank=True, null=True)

    def __str__(self):
        return self.poNumber


class PurchaseOrderItem(models.Model):
    po = models.ForeignKey(PurchaseOrder, related_name='items', on_delete=models.CASCADE)
    itemId = models.CharField(max_length=50, blank=True, null=True)
    itemCode = models.CharField(max_length=50)
    itemName = models.CharField(max_length=255)
    quantityOrdered = models.IntegerField()
    unit = models.CharField(max_length=50)
    unitPriceETB = models.FloatField()
    lineTotalETB = models.FloatField()

    def __str__(self):
        return f"{self.itemName} ({self.quantityOrdered})"


class AssetDisposalRecord(models.Model):
    disposalRef = models.CharField(max_length=50, unique=True)
    assetId = models.CharField(max_length=50, blank=True, null=True)
    assetTag = models.CharField(max_length=50)
    equipmentName = models.CharField(max_length=255)
    category = models.CharField(max_length=50)
    initialPurchaseCostETB = models.FloatField()
    bookValueETB = models.FloatField()
    disposalMethod = models.CharField(max_length=50)
    committeeApprovedDate = models.DateField(auto_now_add=True)
    committeeChairman = models.CharField(max_length=255)
    reservePriceETB = models.FloatField()
    winningBidETB = models.FloatField(blank=True, null=True)
    buyerName = models.CharField(max_length=255, blank=True, null=True)
    buyerReceiptNo = models.CharField(max_length=50, blank=True, null=True)
    status = models.CharField(max_length=50, default='APPRAISAL')
    technicalJustification = models.TextField()

    def __str__(self):
        return self.disposalRef


class HazardousMaterialRecord(models.Model):
    itemId = models.CharField(max_length=50, blank=True, null=True)
    department = models.CharField(max_length=50, default='GENERAL')
    itemCode = models.CharField(max_length=50)
    chemicalName = models.CharField(max_length=255)
    amharicName = models.CharField(max_length=255, blank=True, null=True)
    casNumber = models.CharField(max_length=50)
    unClass = models.CharField(max_length=50)
    storageLocation = models.CharField(max_length=255)
    currentVolume = models.FloatField()
    unit = models.CharField(max_length=50)
    maxAllowableThreshold = models.FloatField()
    storageTempCelsius = models.CharField(max_length=50)
    msdsUrl = models.URLField(blank=True, null=True)
    ppeRequired = models.JSONField(default=list)
    emergencyNeutralizer = models.TextField()
    expirationDate = models.DateField()
    inspectionStatus = models.CharField(max_length=50, default='SAFE')

    def __str__(self):
        return self.chemicalName


class StockBinCardEntry(models.Model):
    itemId = models.CharField(max_length=50)
    itemCode = models.CharField(max_length=50)
    itemName = models.CharField(max_length=255)
    timestamp = models.DateTimeField(auto_now_add=True)
    voucherType = models.CharField(max_length=50)
    voucherNumber = models.CharField(max_length=50)
    warehouseLocation = models.CharField(max_length=255)
    quantityIn = models.FloatField(default=0)
    quantityOut = models.FloatField(default=0)
    balanceStock = models.FloatField(default=0)
    performedBy = models.CharField(max_length=255)
    remarks = models.TextField(blank=True, null=True)

    def __str__(self):
        return f"{self.voucherNumber} - {self.itemName}"


class Warehouse(models.Model):
    code = models.CharField(max_length=50, unique=True)
    name = models.CharField(max_length=255, unique=True)
    campus = models.CharField(max_length=255)
    location = models.CharField(max_length=255, blank=True)
    isActive = models.BooleanField(default=True)

    def __str__(self):
        return f"{self.code} - {self.name}"


class DepartmentStoreBudget(models.Model):
    departmentId = models.CharField(max_length=50)
    departmentName = models.CharField(max_length=255)
    college = models.CharField(max_length=255)
    fiscalYear = models.CharField(max_length=50)
    allocatedBudgetETB = models.FloatField(default=0)
    utilizedBudgetETB = models.FloatField(default=0)
    reservedBudgetETB = models.FloatField(default=0)
    remainingBudgetETB = models.FloatField(default=0)
    hodApprover = models.CharField(max_length=255)

    def __str__(self):
        return f"{self.departmentName} - {self.fiscalYear}"


class DonationGrantAsset(models.Model):
    grantCode = models.CharField(max_length=50)
    donorOrganization = models.CharField(max_length=255)
    projectName = models.CharField(max_length=255)
    assetTag = models.CharField(max_length=50, unique=True)
    itemName = models.CharField(max_length=255)
    valueETB = models.FloatField()
    projectPI = models.CharField(max_length=255)
    projectEndDate = models.DateField()
    handoverStatus = models.CharField(max_length=50, default='IN_PROJECT_USE')
    custodianLab = models.CharField(max_length=255)

    def __str__(self):
        return f"{self.itemName} - {self.donorOrganization}"


class InterStoreTransferRecord(models.Model):
    transferNumber = models.CharField(max_length=50, unique=True)
    sourceWarehouse = models.CharField(max_length=255)
    destinationWarehouse = models.CharField(max_length=255)
    initiatedBy = models.CharField(max_length=255)
    initiatedDate = models.DateField(auto_now_add=True)
    receivedBy = models.CharField(max_length=255, blank=True, null=True)
    receivedDate = models.DateField(blank=True, null=True)
    reason = models.TextField()
    status = models.CharField(max_length=50, default='IN_TRANSIT')
    gatePassRef = models.CharField(max_length=50, blank=True, null=True)
    remarks = models.TextField(blank=True, null=True)

    def __str__(self):
        return self.transferNumber


class InterStoreTransferItem(models.Model):
    transfer = models.ForeignKey(InterStoreTransferRecord, related_name='items', on_delete=models.CASCADE)
    itemId = models.CharField(max_length=50)
    itemCode = models.CharField(max_length=50)
    itemName = models.CharField(max_length=255)
    quantity = models.FloatField()
    unit = models.CharField(max_length=50)

    def __str__(self):
        return f"{self.itemName} ({self.quantity})"


class PropertyReturnRecord(models.Model):
    voucherNumber = models.CharField(max_length=50, unique=True)
    returnerId = models.CharField(max_length=50)
    returnerName = models.CharField(max_length=255)
    returnerType = models.CharField(max_length=50)
    department = models.CharField(max_length=255)
    returnDate = models.DateField(auto_now_add=True)
    receivedBy = models.CharField(max_length=255)
    warehouseLocation = models.CharField(max_length=255)
    reason = models.CharField(max_length=50)
    clearanceId = models.CharField(max_length=50, blank=True, null=True)
    status = models.CharField(max_length=50, default='VERIFIED')
    notes = models.TextField(blank=True, null=True)

    def __str__(self):
        return self.voucherNumber


class PropertyReturnItem(models.Model):
    return_record = models.ForeignKey(PropertyReturnRecord, related_name='items', on_delete=models.CASCADE)
    itemId = models.CharField(max_length=50, blank=True, null=True)
    itemCode = models.CharField(max_length=50)
    itemName = models.CharField(max_length=255)
    quantity = models.FloatField()
    unit = models.CharField(max_length=50)
    condition = models.CharField(max_length=50)
    restockDecision = models.CharField(max_length=50)

    def __str__(self):
        return f"{self.itemName} ({self.condition})"


class CampusGatePassRecord(models.Model):
    gatePassNumber = models.CharField(max_length=50, unique=True)
    bearerName = models.CharField(max_length=255)
    bearerRole = models.CharField(max_length=255)
    bearerIdCard = models.CharField(max_length=50)
    vehiclePlateNumber = models.CharField(max_length=50, blank=True, null=True)
    destination = models.CharField(max_length=255)
    purpose = models.CharField(max_length=50)
    authorizedBy = models.CharField(max_length=255)
    authorizedDate = models.DateTimeField(auto_now_add=True)
    validUntil = models.DateTimeField()
    itemsDescription = models.TextField()
    itemCount = models.IntegerField()
    securityExitTimestamp = models.DateTimeField(blank=True, null=True)
    gateName = models.CharField(max_length=50)
    guardName = models.CharField(max_length=255, blank=True, null=True)
    status = models.CharField(max_length=50, default='AUTHORIZED')

    def __str__(self):
        return self.gatePassNumber


class MaintenanceWorkOrder(models.Model):
    orderNumber = models.CharField(max_length=50, unique=True)
    assetId = models.CharField(max_length=50, blank=True, null=True)
    assetTag = models.CharField(max_length=50, blank=True, null=True)
    equipmentName = models.CharField(max_length=255)
    location = models.CharField(max_length=255)
    reportedBy = models.CharField(max_length=255)
    reportedDepartment = models.CharField(max_length=255)
    reportedDate = models.DateField(auto_now_add=True)
    faultDescription = models.TextField()
    urgency = models.CharField(max_length=50, default='MEDIUM')
    status = models.CharField(max_length=50, default='REPORTED')
    assignedTechnician = models.CharField(max_length=255, blank=True, null=True)
    completionDate = models.DateField(blank=True, null=True)
    estimatedCostETB = models.FloatField(default=0)
    actualCostETB = models.FloatField(blank=True, null=True)
    technicianNotes = models.TextField(blank=True, null=True)

    def __str__(self):
        return self.orderNumber


class PhysicalAuditEntry(models.Model):
    VARIANCE_REASON_CODES = [
        ('DAMAGE', 'Damage'),
        ('LOSS', 'Loss'),
        ('RECEIPT_NOT_POSTED', 'Receipt not posted'),
        ('ISSUE_NOT_POSTED', 'Issue not posted'),
        ('TRANSFER_IN_TRANSIT', 'Transfer in transit'),
        ('COUNT_ERROR', 'Count error'),
        ('OTHER', 'Other'),
    ]

    auditSession = models.ForeignKey(
        'PhysicalAuditSession', on_delete=models.PROTECT,
        related_name='entries', blank=True, null=True
    )
    itemId = models.CharField(max_length=50)
    itemCode = models.CharField(max_length=50)
    itemName = models.CharField(max_length=255)
    warehouse = models.CharField(max_length=255)
    systemStock = models.FloatField()
    physicalCount = models.FloatField()
    variance = models.FloatField()
    unitCostETB = models.FloatField()
    varianceValueETB = models.FloatField()
    auditDate = models.DateField(auto_now_add=True)
    auditorName = models.CharField(max_length=255)
    discrepancyReason = models.TextField(blank=True, null=True)
    varianceReasonCode = models.CharField(max_length=32, choices=VARIANCE_REASON_CODES, blank=True)
    reconciliationStatus = models.CharField(max_length=50, default='PENDING_REVIEW')
    isCounted = models.BooleanField(default=False)
    countedBy = models.ForeignKey(
        User, on_delete=models.PROTECT, related_name='mms_audit_counts',
        blank=True, null=True
    )
    countedAt = models.DateTimeField(blank=True, null=True)

    def __str__(self):
        return f"{self.itemCode} - {self.auditDate}"


class PhysicalAuditSession(models.Model):
    OPEN = 'OPEN'
    CLOSED = 'CLOSED'
    STATUS_CHOICES = [(OPEN, 'Open'), (CLOSED, 'Closed')]

    sessionCode = models.CharField(max_length=50, unique=True)
    title = models.CharField(max_length=255)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=OPEN)
    openedAt = models.DateTimeField(auto_now_add=True)
    closedAt = models.DateTimeField(blank=True, null=True)
    openedBy = models.ForeignKey(
        User, on_delete=models.PROTECT, related_name='mms_audit_sessions_opened'
    )
    closedBy = models.ForeignKey(
        User, on_delete=models.PROTECT, related_name='mms_audit_sessions_closed',
        blank=True, null=True
    )

    class Meta:
        ordering = ['-openedAt', '-id']
        constraints = [
            models.UniqueConstraint(
                fields=['status'],
                condition=models.Q(status='OPEN'),
                name='one_open_mms_audit_session',
            ),
        ]

    def __str__(self):
        return self.sessionCode


class MMSAuditEvent(models.Model):
    actor = models.ForeignKey(User, on_delete=models.SET_NULL, blank=True, null=True)
    actor_name = models.CharField(max_length=255)
    actor_role = models.CharField(max_length=50)
    action = models.CharField(max_length=50)
    record_type = models.CharField(max_length=100)
    record_id = models.CharField(max_length=100)
    before = models.JSONField(blank=True, null=True)
    after = models.JSONField(blank=True, null=True)
    timestamp = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-timestamp', '-id']

    def __str__(self):
        return f"{self.record_type} {self.record_id}: {self.action}"


# =====================================================================
# HARDWARE & IOT MODELS
# =====================================================================

class SmartIoTDevice(models.Model):
    deviceCode = models.CharField(max_length=50, unique=True)
    name = models.CharField(max_length=255)
    amharicName = models.CharField(max_length=255, blank=True, null=True)
    deviceType = models.CharField(max_length=50)
    campus = models.CharField(max_length=50)
    buildingBlock = models.CharField(max_length=100)
    roomOrZone = models.CharField(max_length=100)
    ipAddress = models.CharField(max_length=50, blank=True, null=True)
    macAddress = models.CharField(max_length=50, blank=True, null=True)
    protocol = models.CharField(max_length=50, default='MQTT')
    status = models.CharField(max_length=50, default='ONLINE')
    relayState = models.CharField(max_length=50, blank=True, null=True)
    signalDbm = models.IntegerField(default=-50)
    firmwareVersion = models.CharField(max_length=50, default='v1.0.0')
    lastHeartbeat = models.DateTimeField(auto_now=True)
    telemetry = models.JSONField(default=list)

    cameraUsernameEnc = models.TextField(blank=True, default="")
    cameraPasswordEnc = models.TextField(blank=True, default="")

    def __str__(self):
        return f"{self.deviceCode} - {self.name}"


class SecurityCameraFeed(models.Model):
    device = models.OneToOneField(SmartIoTDevice, on_delete=models.CASCADE, related_name='camera_feed')
    streamUrl = models.URLField(max_length=500)
    resolution = models.CharField(max_length=50, default='1080p FHD')
    fps = models.IntegerField(default=30)
    motionDetected = models.BooleanField(default=False)
    aiObjectDetection = models.JSONField(default=dict)

    def __str__(self):
        return f"Camera - {self.device.deviceCode}"


class BiometricAttendanceEvent(models.Model):
    deviceId = models.CharField(max_length=50)
    deviceCode = models.CharField(max_length=50)
    userId = models.CharField(max_length=50)
    userName = models.CharField(max_length=255)
    userRole = models.CharField(max_length=50)
    method = models.CharField(max_length=50)
    timestamp = models.DateTimeField(auto_now_add=True)
    direction = models.CharField(max_length=50)
    gateName = models.CharField(max_length=255)
    matchedScorePercent = models.FloatField()
    authStatus = models.CharField(max_length=50)

    def __str__(self):
        return f"{self.userName} - {self.gateName}"


class IoTHardwareAlert(models.Model):
    deviceId = models.CharField(max_length=50)
    deviceCode = models.CharField(max_length=50)
    deviceName = models.CharField(max_length=255)
    deviceType = models.CharField(max_length=50)
    campus = models.CharField(max_length=50)
    zone = models.CharField(max_length=255)
    severity = models.CharField(max_length=50)
    title = models.CharField(max_length=255)
    message = models.TextField()
    timestamp = models.DateTimeField(auto_now_add=True)
    isAcknowledged = models.BooleanField(default=False)
    acknowledgedBy = models.CharField(max_length=255, blank=True, null=True)
    autoActionTaken = models.CharField(max_length=255, blank=True, null=True)

    def __str__(self):
        return f"{self.severity} - {self.title}"
# =====================================================================
# UNIVERSAL IOT LAYER (separate from SmartIoTDevice — do not remove)
# =====================================================================
import secrets as _secrets


def _new_device_token():
    return _secrets.token_urlsafe(32)


class IoTUniversalDevice(models.Model):
    device_code = models.CharField(max_length=64, unique=True)
    name = models.CharField(max_length=200)
    category = models.CharField(max_length=100, blank=True, default='')
    device_type = models.CharField(max_length=100, blank=True, default='')
    protocol = models.CharField(max_length=50, default='HTTP')
    campus = models.CharField(max_length=100, blank=True, default='')
    location = models.CharField(max_length=200, blank=True, default='')
    device_token = models.CharField(max_length=128, default=_new_device_token)
    is_active = models.BooleanField(default=True)
    mapping_config = models.JSONField(default=dict, blank=True)
    control_config = models.JSONField(default=dict, blank=True)
    stream_config = models.JSONField(default=dict, blank=True)
    last_seen = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.device_code} - {self.name}"


class IoTTelemetry(models.Model):
    device = models.ForeignKey(IoTUniversalDevice, on_delete=models.CASCADE, related_name='telemetry')
    metric_name = models.CharField(max_length=100)
    value = models.FloatField()
    unit = models.CharField(max_length=32, blank=True, default='')
    status = models.CharField(max_length=16, default='NORMAL')
    timestamp = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-timestamp']


class IoTUniversalAlert(models.Model):
    device = models.ForeignKey(IoTUniversalDevice, on_delete=models.CASCADE, related_name='alerts')
    severity = models.CharField(max_length=16, default='INFO')
    title = models.CharField(max_length=255)
    message = models.TextField(blank=True, default='')
    timestamp = models.DateTimeField(auto_now_add=True)
    is_acknowledged = models.BooleanField(default=False)
    acknowledged_by = models.CharField(max_length=255, blank=True, null=True)
    acknowledged_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-timestamp']


class IoTAutomationRule(models.Model):
    name = models.CharField(max_length=200)
    condition_device = models.ForeignKey(
        IoTUniversalDevice, on_delete=models.CASCADE, related_name='condition_rules')
    condition_metric = models.CharField(max_length=100)
    condition_operator = models.CharField(max_length=4, default='>')
    condition_value = models.FloatField()
    action_type = models.CharField(max_length=32, default='CREATE_ALERT')
    action_target_device = models.ForeignKey(
        IoTUniversalDevice, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='action_rules')
    action_payload = models.JSONField(default=dict, blank=True)
    cooldown_seconds = models.IntegerField(default=300)
    is_active = models.BooleanField(default=True)
    last_triggered = models.DateTimeField(null=True, blank=True)

    def __str__(self):
        return self.name


class IoTCommandLog(models.Model):
    device = models.ForeignKey(IoTUniversalDevice, on_delete=models.CASCADE, related_name='command_logs')
    command = models.CharField(max_length=100)
    payload_sent = models.JSONField(default=dict, blank=True)
    initiated_by = models.CharField(max_length=255, blank=True, default='')
    status = models.CharField(max_length=16, default='PENDING')
    response_details = models.TextField(blank=True, default='')
    timestamp = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-timestamp']