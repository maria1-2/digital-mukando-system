from django.core.management.base import BaseCommand
from django.utils import timezone
from decimal import Decimal
from datetime import date, timedelta
import random
from mukando_app.models import User, MukandoGroup, Contribution, Loan, LoanRepayment, MemberCreditScore, LoanRiskSnapshot


class Command(BaseCommand):
    help = 'Generate 1000 synthetic records for ML-like analysis and testing'

    def add_arguments(self, parser):
        parser.add_argument(
            '--members',
            type=int,
            default=100,
            help='Number of synthetic members to create'
        )
        parser.add_argument(
            '--cycles',
            type=int,
            default=3,
            help='Number of contribution cycles to simulate'
        )

    def handle(self, *args, **options):
        num_members = options['members']
        num_cycles = options['cycles']

        self.stdout.write(self.style.SUCCESS(f'Starting synthetic data generation: {num_members} members, {num_cycles} cycles'))

        # Get or create default group
        group = MukandoGroup.objects.first()
        if not group:
            group = MukandoGroup.objects.create(
                name='Mukando Savings Group',
                contribution_amount=Decimal('100.00'),
                contribution_cycle='monthly',
                interest_rate=Decimal('10.00'),
                late_penalty_rate=Decimal('2.00'),
                start_date=date.today() - timedelta(days=90),
                end_date=date.today() + timedelta(days=30),
                session_status='active'
            )
            self.stdout.write(self.style.SUCCESS(f'Created group: {group.name}'))

        # Create synthetic members
        members = []
        existing_members_count = User.objects.filter(role='member').count()
        
        for i in range(num_members):
            username = f'member_{existing_members_count + i + 1}'
            try:
                user = User.objects.create_user(
                    username=username,
                    email=f'{username}@mukando.local',
                    first_name=f'Synthetic Member {i+1}',
                    last_name=f'Member{i+1}',
                    password='testpass123',
                    role='member',
                    status='active'
                )
                members.append(user)
                group.members.add(user)
                if (i + 1) % 20 == 0:
                    self.stdout.write(f'  Created {i+1} members...')
            except Exception as e:
                self.stdout.write(self.style.WARNING(f'  Skipped member {username}: {e}'))

        self.stdout.write(self.style.SUCCESS(f'Created {len(members)} synthetic members'))

        # Generate contributions and loans for each cycle
        total_contributions = 0
        total_loans = 0
        total_scores = 0
        total_predictions = 0

        start_date = group.start_date or (date.today() - timedelta(days=90))

        for cycle in range(num_cycles):
            cycle_date = start_date + timedelta(days=30 * cycle)
            self.stdout.write(f'\nGenerating cycle {cycle + 1} data (around {cycle_date})...')

            for member in members:
                # Generate contributions (80% on-time, 15% late, 5% missed)
                rand = random.random()
                if rand < 0.80:
                    # On-time contribution
                    try:
                        contribution = Contribution.objects.create(
                            member=member,
                            group=group,
                            amount=group.contribution_amount,
                            month=cycle_date.strftime('%B %Y'),
                            payment_date=cycle_date,
                            status='completed',
                            receipt_number=f'RCP-{cycle}-{member.id}-{random.randint(10000, 99999)}'
                        )
                        total_contributions += 1
                    except Exception as e:
                        pass
                elif rand < 0.95:
                    # Late contribution
                    try:
                        late_date = cycle_date + timedelta(days=random.randint(5, 15))
                        contribution = Contribution.objects.create(
                            member=member,
                            group=group,
                            amount=group.contribution_amount,
                            month=cycle_date.strftime('%B %Y'),
                            payment_date=late_date,
                            status='late',
                            receipt_number=f'RCP-{cycle}-{member.id}-{random.randint(10000, 99999)}'
                        )
                        total_contributions += 1
                    except Exception as e:
                        pass
                # else: 5% missed (no contribution record)

                # Generate loans (20% of members get loans per cycle)
                if random.random() < 0.20:
                    loan_amount = Decimal(str(random.randint(200, 1000)))
                    loan_duration = random.choice(['weekly', 'bi-weekly', 'monthly'])
                    due_date = cycle_date + timedelta(days=random.randint(14, 60))

                    try:
                        loan = Loan.objects.create(
                            member=member,
                            group=group,
                            amount=loan_amount,
                            interest_rate=group.interest_rate,
                            status='approved',
                            duration=loan_duration,
                            purpose=f'Synthetic loan cycle {cycle + 1}',
                            request_date=cycle_date - timedelta(days=random.randint(1, 5)),
                            approval_date=cycle_date,
                            due_date=due_date,
                            total_repayable=loan_amount * (1 + group.interest_rate / Decimal('100')),
                            amount_repaid=Decimal('0')
                        )
                        total_loans += 1

                        # 70% of approved loans get repaid, 20% are overdue, 10% are active/pending
                        rand_status = random.random()
                        if rand_status < 0.70 and due_date < date.today():
                            # Mark as repaid
                            loan.status = 'repaid'
                            loan.amount_repaid = loan.total_repayable
                            loan.save()

                            # Create repayment records
                            num_repayments = random.randint(1, 3)
                            remaining = loan.total_repayable
                            for rep in range(num_repayments):
                                if rep == num_repayments - 1:
                                    rep_amount = remaining
                                else:
                                    rep_amount = remaining / Decimal(str(num_repayments - rep))
                                    rep_amount = rep_amount.quantize(Decimal('0.01'))

                                try:
                                    repayment = LoanRepayment.objects.create(
                                        loan=loan,
                                        amount=rep_amount,
                                        interest_portion=rep_amount * group.interest_rate / Decimal('100'),
                                        repayment_date=due_date - timedelta(days=random.randint(0, 30))
                                    )
                                except Exception as e:
                                    pass

                                remaining -= rep_amount

                    except Exception as e:
                        pass

        # Generate historical credit scores
        self.stdout.write('\nGenerating historical credit score snapshots...')
        for member in members:
            # Create 3-5 historical score snapshots per member
            num_snapshots = random.randint(3, 5)
            for snapshot_idx in range(num_snapshots):
                snapshot_date = start_date + timedelta(days=30 * snapshot_idx)

                # Simulate score progression (typically improving over time)
                base_score = random.randint(40, 95)
                score = min(100, base_score + (snapshot_idx * 5))

                try:
                    member_score = MemberCreditScore.objects.create(
                        member=member,
                        group=group,
                        score=score,
                        risk_level='LOW' if score >= 80 else 'MEDIUM' if score >= 60 else 'HIGH',
                        max_borrowable=Decimal(str(random.randint(100, 1000))).quantize(Decimal('0.01')),
                        contribution_streak=random.randint(1, 12),
                        payment_on_time_rate=Decimal(str(random.randint(60, 100))),
                        factors_json={
                            'contribution_history': random.randint(50, 100),
                            'payment_timeliness': random.randint(50, 100),
                            'debt_capacity': random.randint(50, 100),
                            'loan_status': random.randint(50, 100),
                        },
                        calculated_at=snapshot_date
                    )
                    total_scores += 1
                except Exception as e:
                    pass

        # Generate historical loan risk predictions
        self.stdout.write('Generating historical loan risk prediction snapshots...')
        loans = Loan.objects.filter(group=group)[:200]  # Take sample of loans

        for loan in loans:
            # Create 2-4 risk snapshots per loan
            num_snapshots = random.randint(2, 4)
            for snapshot_idx in range(num_snapshots):
                snapshot_date = loan.approval_date + timedelta(days=15 * snapshot_idx)

                # Simulate risk probability evolution
                base_probability = random.randint(20, 80)
                if loan.status == 'repaid':
                    probability = max(0, base_probability - (snapshot_idx * 15))
                else:
                    probability = min(100, base_probability + (snapshot_idx * 10))

                try:
                    risk_snapshot = LoanRiskSnapshot.objects.create(
                        loan=loan,
                        default_probability=probability,
                        risk_level='CRITICAL' if probability >= 80 else 'MEDIUM' if probability >= 35 else 'SAFE',
                        red_flags=[
                            'Member has history of late payments',
                            'Loan amount exceeds recommended limit',
                            'Short repayment duration increases risk'
                        ] if probability > 60 else []
                    )
                    total_predictions += 1
                except Exception as e:
                    pass

        # Summary
        self.stdout.write(self.style.SUCCESS('\n' + '='*60))
        self.stdout.write(self.style.SUCCESS(f'Synthetic data generation complete!'))
        self.stdout.write(self.style.SUCCESS('='*60))
        self.stdout.write(f'  Members created: {len(members)}')
        self.stdout.write(f'  Contributions generated: {total_contributions}')
        self.stdout.write(f'  Loans generated: {total_loans}')
        self.stdout.write(f'  Credit score snapshots: {total_scores}')
        self.stdout.write(f'  Risk prediction snapshots: {total_predictions}')
        self.stdout.write(f'  Total records: {len(members) + total_contributions + total_loans + total_scores + total_predictions}')
        self.stdout.write(self.style.SUCCESS('='*60))
