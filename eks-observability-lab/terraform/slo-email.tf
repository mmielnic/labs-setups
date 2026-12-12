# Latency SLO owned by the email service itself (APM SLO, so it shows under
# APM -> email -> Monitoring -> SLOs).
#
# Normal p95 is ~5-7 ms. During the emailMemoryLeak / "email 3.2.0" demo it
# swings between ~25 ms and ~360 ms, so 5-minute windows above 100 ms are
# clearly bad. Its role in the story is the release gate: a canary of a new
# version is judged against this SLO before it reaches all traffic.
#
# Note: it only sees latency. Requests lost when the container is OOMKilled
# never produce an email span; those failures are visible only on checkout's
# side (the "Checkout errors by operation" SLO, HTTP POST permutation).
#
# The other SLOs are managed in the UI and referenced by ID in alerts-slo.tf;
# this one is managed here.
resource "coralogix_slo_v2" "email_latency" {
  name        = "Email p95 latency"
  description = "email p95 latency at or under 100 ms in at least 99% of 5-minute windows over 7 days"

  target_threshold_percentage = 99
  product_type                = "apm"

  sli = {
    apm_sli = {
      services = ["email"]
      latency_config = {
        quantile    = { percentile = 0.95 }
        threshold   = 100
        time_window = "5_minutes"
      }
    }
  }

  window = {
    slo_time_frame = "7_days"
  }

  ownership_tags = {
    service     = { static_values = ["email"] }
    environment = { static_values = ["eks-lab"] }
    team        = { static_values = ["eks-observability"] }
  }

  labels = {
    managed_by = "terraform"
  }
}
