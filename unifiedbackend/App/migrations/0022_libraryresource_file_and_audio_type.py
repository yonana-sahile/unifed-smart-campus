from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('App', '0021_transcript_document_hash_transcript_issued_by'),
    ]

    operations = [
        migrations.AddField(
            model_name='libraryresource',
            name='file',
            field=models.FileField(
                blank=True,
                null=True,
                upload_to='library_resources/%Y/%m/%d/',
            ),
        ),
        migrations.AlterField(
            model_name='libraryresource',
            name='resource_type',
            field=models.CharField(
                choices=[
                    ('BOOK', 'Book'),
                    ('VIDEO', 'Video'),
                    ('AUDIO', 'Audio'),
                    ('ARTICLE', 'Article'),
                    ('LECTURE_NOTE', 'Lecture Note'),
                ],
                max_length=20,
            ),
        ),
    ]
