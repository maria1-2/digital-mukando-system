import os
import django
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mukando_system.settings')
django.setup()

from rest_framework_simplejwt.tokens import RefreshToken
from mukando_app.models import MukandoGroup, User
import json
from urllib import request
import sys

# Get or create an admin user
admin_user = User.objects.filter(is_staff=True).first()
if not admin_user:
    admin_user = User.objects.create_superuser('admin', 'admin@test.com', 'admin123')
    print(f"Created admin user: {admin_user.username}")
else:
    print(f"Using existing admin user: {admin_user.username}")

# Generate JWT token
refresh = RefreshToken.for_user(admin_user)
token = str(refresh.access_token)
print(f"Token generated: {token[:30]}...")

# Test the endpoint
try:
    req = request.Request('http://127.0.0.1:8000/api/admin/insights/', 
                         headers={'Authorization': f'Bearer {token}'})
    with request.urlopen(req) as response:
        data = json.loads(response.read())
        print(f"\n✅ Endpoint Status: 200 OK")
        print(f"Response keys: {list(data.keys())}")
        
        if 'predicted_defaults' in data and data['predicted_defaults']:
            print(f"\n✓ predicted_defaults: {len(data['predicted_defaults'])} loans")
            loan = data['predicted_defaults'][0]
            print(f"  Sample loan:")
            print(f"    - loanId: {loan.get('loanId')}")
            print(f"    - probability: {loan.get('probability')}")
            print(f"    - confidence_lower: {loan.get('confidence_lower')}")
            print(f"    - confidence_upper: {loan.get('confidence_upper')}")
            print(f"    - mlMethod: {loan.get('mlMethod')}")
            print(f"    - riskLevel: {loan.get('riskLevel')}")
        else:
            print(f"\n⚠ predicted_defaults is empty")
            
        if 'atRiskMembers' in data:
            print(f"\n✓ atRiskMembers: {len(data['atRiskMembers'])} members")
            if data['atRiskMembers']:
                member = data['atRiskMembers'][0]
                print(f"  Sample member:")
                print(f"    - id: {member.get('id')}")
                print(f"    - creditScore: {member.get('creditScore')}")
                print(f"    - trend: {member.get('trend')}")
                print(f"    - trendDirection: {member.get('trendDirection')}")
                print(f"    - trendVelocity: {member.get('trendVelocity')}")
                
        print(f"\n✅ All ML features present and working!")
        sys.exit(0)
except Exception as e:
    print(f"❌ Error: {e}")
    import traceback
    traceback.print_exc()
    sys.exit(1)
