"""
Management command: send_loan_reminders
----------------------------------------
Run this on a schedule (cron / Render cron job / Windows Task Scheduler) to push
due-date and overdue notifications to members.

Suggested schedule: once per day, early morning.

  python manage.py send_loan_reminders

Render cron job example (render.yaml):
  - type: cron
    name: loan-reminders
    schedule: "0 6 * * *"   # 06:00 UTC daily
    buildCommand: pip install -r requirements.txt
    startCommand: python manage.py send_loan_reminders
"""

from datetime import date, timedelta

from django.core.management.base import BaseCommand

from mukando_app.models import Loan, Notification
from mukando_app.views import _notify


class Command(BaseCommand):
    help = "Send push notifications for loans that are due soon or overdue."

    # Reminders sent N days before the due date.
    UPCOMING_REMINDERS = [
        (3, "Loan Due in 3 Days",
         "Your loan of ${amount} is due in 3 days on {due_date}. "
         "Please prepare your repayment to avoid late penalties."),
        (1, "Loan Due Tomorrow",
         "Your loan of ${amount} is due TOMORROW ({due_date}). "
         "Repay now to avoid a late-payment penalty."),
        (0, "Loan Due Today",
         "Your loan of ${amount} is due TODAY ({due_date}). "
         "Please make your repayment immediately."),
    ]

    def handle(self, *args, **options):
        today = date.today()
        sent = 0

        # ── Upcoming reminders (3 days, 1 day, same day) ──────────────────────
        for days_ahead, title, template in self.UPCOMING_REMINDERS:
            target_date = today + timedelta(days=days_ahead)
            loans = (
                Loan.objects
                .filter(status="approved", due_date=target_date)
                .select_related("member")
            )
            for loan in loans:
                if loan.amount_repaid >= loan.total_repayable:
                    continue  # already fully repaid
                # Deduplicate: only one reminder per title per member per day.
                already_sent = Notification.objects.filter(
                    member=loan.member,
                    title=title,
                    created_at__date=today,
                ).exists()
                if already_sent:
                    continue
                message = template.format(
                    amount=f"{loan.amount:,.2f}",
                    due_date=loan.due_date.strftime("%d %b %Y"),
                )
                _notify(
                    member=loan.member,
                    title=title,
                    message=message,
                    ntype="loan",
                    data={"screen": "repay", "loanId": str(loan.id)},
                )
                sent += 1
                self.stdout.write(
                    f"  [DUE-{days_ahead}d] {loan.member.get_full_name() or loan.member.username} "
                    f"– loan #{loan.id}"
                )

        # ── Overdue notifications ──────────────────────────────────────────────
        overdue_loans = (
            Loan.objects
            .filter(status="approved", due_date__lt=today)
            .select_related("member")
        )
        for loan in overdue_loans:
            if loan.amount_repaid >= loan.total_repayable:
                continue
            already_sent_today = Notification.objects.filter(
                member=loan.member,
                title="Loan Overdue",
                created_at__date=today,
            ).exists()
            if already_sent_today:
                continue
            days_overdue = (today - loan.due_date).days
            _notify(
                member=loan.member,
                title="Loan Overdue",
                message=(
                    f"Your loan of ${loan.amount:,.2f} is {days_overdue} day(s) overdue "
                    f"(due {loan.due_date.strftime('%d %b %Y')}). "
                    "A late-payment penalty is being applied. Please repay immediately."
                ),
                ntype="loan",
                data={"screen": "repay", "loanId": str(loan.id)},
            )
            sent += 1
            self.stdout.write(
                self.style.WARNING(
                    f"  [OVERDUE-{days_overdue}d] {loan.member.get_full_name() or loan.member.username} "
                    f"– loan #{loan.id}"
                )
            )

        self.stdout.write(self.style.SUCCESS(f"Done. {sent} notification(s) sent."))
