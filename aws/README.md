# V-MDM on AWS — Pitch Proof

This folder is the **AWS story** for V-MDM. It has two halves:

1. **Live "hybrid proof" resources** — already created in account `369672853126` (`us-east-1`).
   Open the AWS console during the pitch and these are real and visible.
2. **`vmdm-aws-stack.yaml`** — a validated CloudFormation template that provisions the
   *full* stack (EC2 + RDS + S3 + CloudWatch) in one command when you're ready to go live.

---

## 1. What is live right now (real resources)

| Service | Resource | What it proves |
|---|---|---|
| **S3** | `vmdm-telemetry-369672853126` | "Every log, app-usage record and report goes to S3." Private, encrypted (AES256), versioned, lifecycle: Standard → IA @30d → Glacier @90d → expire @365d. Contains sample `app-usage/`, `logs/`, `reports/` objects. |
| **IAM** | policy `VMDM-Backend-Telemetry`, role `VMDM-EC2-Role`, instance profile `VMDM-EC2-Profile` | Least-privilege: the backend can write telemetry to S3 and push metrics/logs — nothing else. |
| **CloudWatch** | log group `/vmdm/server`, dashboard `VMDM-Overview`, alarm `VMDM-DeviceCheckInFailures-High` | "CloudWatch watches us and alerts the moment something breaks." The alarm is currently in **ALARM** state from a simulated check-in-failure spike. |
| **SNS** | topic `vmdm-alerts` | Where alarm notifications fan out (add an email/SMS subscription to receive them). |

### Show it in the pitch
```bash
# Telemetry actually in S3
aws s3 ls s3://vmdm-telemetry-369672853126/ --recursive --human-readable

# CloudWatch alarm firing
aws cloudwatch describe-alarms --alarm-names VMDM-DeviceCheckInFailures-High \
  --query 'MetricAlarms[].{name:AlarmName,state:StateValue}' --output table
```
Dashboard (console):
`https://us-east-1.console.aws.amazon.com/cloudwatch/home?region=us-east-1#dashboards/dashboard/VMDM-Overview`

---

## 2. Deploy the full stack (EC2 + RDS) when ready

Costs money (RDS ~ $0.5–1/day, EC2 t3.micro free-tier). One command:

```bash
aws cloudformation deploy \
  --stack-name vmdm \
  --template-file aws/vmdm-aws-stack.yaml \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides \
      KeyName=<your-ec2-keypair> \
      DBPassword=<strong-password-min-10> \
      AllowedAdminCidr=<your.ip>/32
```

Get the outputs (console URL, RDS endpoint, bucket):
```bash
aws cloudformation describe-stacks --stack-name vmdm \
  --query 'Stacks[0].Outputs' --output table
```

The template provisions: VPC + 2 subnets + IGW, EC2 (Ubuntu 22.04, Docker bootstrapped via UserData),
RDS PostgreSQL 16 (encrypted, 7-day backups, private), its own S3 telemetry bucket, SNS topic,
and EC2-CPU + RDS-storage alarms. `Database` uses `DeletionPolicy: Snapshot` and the bucket `Retain`,
so a teardown keeps your data safe.

### Tear the full stack down
```bash
aws cloudformation delete-stack --stack-name vmdm
```

---

## 3. Tear down the live proof resources (cleanup)

```bash
# S3 (must empty first; bucket keeps versions)
aws s3 rm s3://vmdm-telemetry-369672853126 --recursive
aws s3api delete-bucket --bucket vmdm-telemetry-369672853126
# CloudWatch
aws cloudwatch delete-dashboards --dashboard-names VMDM-Overview
aws cloudwatch delete-alarms --alarm-names VMDM-DeviceCheckInFailures-High
aws logs delete-log-group --log-group-name /vmdm/server
aws sns delete-topic --topic-arn arn:aws:sns:us-east-1:369672853126:vmdm-alerts
# IAM
aws iam remove-role-from-instance-profile --instance-profile-name VMDM-EC2-Profile --role-name VMDM-EC2-Role
aws iam delete-instance-profile --instance-profile-name VMDM-EC2-Profile
aws iam detach-role-policy --role-name VMDM-EC2-Role --policy-arn arn:aws:iam::369672853126:policy/VMDM-Backend-Telemetry
aws iam delete-role --role-name VMDM-EC2-Role
aws iam delete-policy --policy-arn arn:aws:iam::369672853126:policy/VMDM-Backend-Telemetry
```

---

## Note on today's reality
V-MDM currently runs on **Azure** (one VM + Docker Compose + Caddy + a Postgres container).
This AWS setup is the **cloud-native target**: the same app, but with the database handed to
**RDS** (managed, automatic backups, failover-ready) and all device telemetry streamed to **S3**
(cheap, durable, effectively unlimited) — exactly the pitch narrative, now backed by real resources.
