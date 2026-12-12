# SLO alerts for the Astronomy Shop SLOs.
#
# The SLOs themselves are managed in the Coralogix UI / API (not Terraform), so
# they are referenced here by ID. Each SLO gets three alerts:
#
#   fast burn   - dual mode, 1 h window, 10x: a week's budget would be gone in
#                 well under a day; the dual mode also fires on a sharp quality
#                 drop in the last 10 minutes. For outages.
#   slow burn   - single mode, 6 h window, 3x: steady degradation that would
#                 empty the budget in about 2 days.
#   budget low  - remaining error budget at or below 25% (P3) / 10% (P2).
#
# Burn-rate alerts only start evaluating once a full window has passed after
# creation (1 h / 6 h).

locals {
  slo_alert_targets = {
    checkout_availability = {
      slo_id = "dc56fe67-2232-4ccf-a72c-bd97c93701a5"
      label  = "Checkout availability"
    }
    payment_latency = {
      slo_id = "6389cb3e-938c-407a-bfbf-d99daf39ced3"
      label  = "Payment p95 latency"
    }
    checkout_operation_errors = {
      slo_id = "09967de9-6041-4528-8db7-104822d5769a"
      label  = "Checkout errors by operation"
    }
    order_confirmation_emails = {
      slo_id = "b0854ab7-e31b-4ad5-ba0b-12576c361f45"
      label  = "Order confirmation emails delivered"
    }
    email_latency = {
      slo_id = coralogix_slo_v2.email_latency.id
      label  = "Email p95 latency"
    }
  }

  slo_alert_labels = {
    environment = "aws-eks-lab"
    category    = "slo"
    cluster     = "msm-tam-lab-cluster"
    managed_by  = "terraform"
  }
}

resource "coralogix_alert" "slo_fast_burn" {
  for_each = local.slo_alert_targets

  name        = "EKS Lab SLO - ${each.value.label} - Fast Burn"
  description = "Error budget of '${each.value.label}' is burning 10x faster than sustainable over the last hour, or quality dropped sharply in the last 10 minutes."
  enabled     = true
  labels      = local.slo_alert_labels

  type_definition = {
    slo_threshold = {
      slo_definition = {
        slo_id = each.value.slo_id
      }
      burn_rate = {
        dual = {
          time_duration = {
            duration = 1
            unit     = "HOURS"
          }
        }
        rules = [{
          condition = {
            threshold = 10
          }
          override = {
            priority = "P2"
          }
        }]
      }
    }
  }
}

resource "coralogix_alert" "slo_slow_burn" {
  for_each = local.slo_alert_targets

  name        = "EKS Lab SLO - ${each.value.label} - Slow Burn"
  description = "Error budget of '${each.value.label}' is burning 3x faster than sustainable over the last 6 hours."
  enabled     = true
  labels      = local.slo_alert_labels

  type_definition = {
    slo_threshold = {
      slo_definition = {
        slo_id = each.value.slo_id
      }
      burn_rate = {
        single = {
          time_duration = {
            duration = 6
            unit     = "HOURS"
          }
        }
        rules = [{
          condition = {
            threshold = 3
          }
          override = {
            priority = "P3"
          }
        }]
      }
    }
  }
}

resource "coralogix_alert" "slo_budget_low" {
  for_each = local.slo_alert_targets

  name        = "EKS Lab SLO - ${each.value.label} - Error Budget Low"
  description = "Remaining error budget of '${each.value.label}' is at or below 25% (P3) / 10% (P2)."
  enabled     = true
  labels      = local.slo_alert_labels

  type_definition = {
    slo_threshold = {
      slo_definition = {
        slo_id = each.value.slo_id
      }
      error_budget = {
        rules = [
          {
            condition = {
              threshold = 25
            }
            override = {
              priority = "P3"
            }
          },
          {
            condition = {
              threshold = 10
            }
            override = {
              priority = "P2"
            }
          }
        ]
      }
    }
  }
}
