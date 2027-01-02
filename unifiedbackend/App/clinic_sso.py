import base64
import hashlib
import hmac
import os
import time

from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

SECRET = os.environ.get("CARESYNC_SSO_SECRET", "")


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def clinic_sso_token(request):
    if not SECRET:
        return Response({"detail": "SSO not configured"}, status=500)

    user = request.user
    sid = getattr(user, "studentId", None) or getattr(user, "student_id", None)
    if not sid:
        return Response({"detail": "Not a student account"}, status=400)

    exp = int(time.time()) + 300  # 5 minutes
    payload = f"{sid}|{exp}"
    sig = hmac.new(SECRET.encode(), payload.encode(), hashlib.sha256).hexdigest()
    token = base64.urlsafe_b64encode(f"{payload}|{sig}".encode()).decode()
    return Response({"token": token, "studentId": sid})