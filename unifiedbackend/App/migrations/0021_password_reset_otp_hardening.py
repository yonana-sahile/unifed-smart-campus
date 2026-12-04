from django.db import migrations, models
import hashlib


def hash_existing_otps(apps, schema_editor):
    PasswordResetOTP = apps.get_model('App', 'PasswordResetOTP')
    from django.conf import settings

    for reset in PasswordResetOTP.objects.all().iterator():
        otp_code = getattr(reset, 'otp_code', '')
        if otp_code:
            reset.otp_hash = hashlib.sha256(
                f"{settings.SECRET_KEY}:{otp_code}".encode('utf-8')
            ).hexdigest()
            reset.save(update_fields=['otp_hash'])


class Migration(migrations.Migration):

    dependencies = [
        ('App', '0020_question_created_by'),
    ]

    operations = [
        migrations.AddField(
            model_name='passwordresetotp',
            name='otp_hash',
            field=models.CharField(blank=True, default='', max_length=64),
        ),
        migrations.AddField(
            model_name='passwordresetotp',
            name='failed_attempts',
            field=models.PositiveSmallIntegerField(default=0),
        ),
        migrations.RunPython(hash_existing_otps, migrations.RunPython.noop),
        migrations.RemoveField(
            model_name='passwordresetotp',
            name='otp_code',
        ),
    ]
