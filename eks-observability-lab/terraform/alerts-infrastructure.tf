resource "coralogix_alert" "container_restarts" {
  name        = "EKS Lab - Container Restarts"
  description = "Detects repeated container restarts in the Astronomy Shop namespace."
  enabled     = true

  labels = {
    environment = "aws-eks-lab"
    category    = "infrastructure"
    platform    = "kubernetes"
    cluster     = "msm-tam-lab-cluster"
    managed_by  = "terraform"
  }

  group_by = [
    "k8s_cluster_name",
    "k8s_container_name",
    "k8s_namespace_name",
    "k8s_pod_name"
  ]

  type_definition = {
    metric_threshold = {
      metric_filter = {
        promql = <<-EOT
          max by (
            k8s_cluster_name,
            k8s_container_name,
            k8s_namespace_name,
            k8s_pod_name
          ) (
            increase(
              k8s_container_restarts__restart_{
                k8s_cluster_name="msm-tam-lab-cluster",
                k8s_namespace_name="demo"
              }[5m]
            )
          )
        EOT
      }

      rules = [{
        condition = {
          condition_type = "MORE_THAN_OR_EQUALS"
          threshold      = 3
          for_over_pct   = 25
          of_the_last    = "5_MINUTES"
        }

        override = {
          priority = "P3"
        }
      }]

      missing_values = {
        replace_with_zero = false
      }

      no_data_policy = {
        state = "NO_DATA"
      }
    }
  }
}
# Predictive memory alert: fires when a container's memory trend over the last
# 3 minutes says it will reach its memory limit within 10 minutes. A container
# that sits high but flat (kafka and accounting run at ~80-85%) never fires;
# a leak does. In the emailMemoryLeak dry run (1000x) it crossed 100% about
# 2 minutes before the first OOMKill.
resource "coralogix_alert" "container_memory_limit_forecast" {
  name        = "EKS Lab - Container Will Hit Memory Limit"
  description = "Memory trend of an Astronomy Shop container predicts it will reach its memory limit within 10 minutes (likely OOMKill)."
  enabled     = true

  labels = {
    environment = "aws-eks-lab"
    category    = "infrastructure"
    platform    = "kubernetes"
    cluster     = "msm-tam-lab-cluster"
    managed_by  = "terraform"
  }

  group_by = [
    "k8s_cluster_name",
    "k8s_container_name",
    "k8s_namespace_name",
    "k8s_pod_name"
  ]

  # Email on trigger and on resolve (used as the opening of the
  # "Something is about to break" demo story).
  notification_group = {
    webhooks_settings = [{
      recipients          = ["maria.mielniczuk@coralogix.com"]
      notify_on           = "Triggered and Resolved"
      retriggering_period = { minutes = 10 }
    }]
  }

  type_definition = {
    metric_threshold = {
      metric_filter = {
        promql = <<-EOT
          100 *
          max by (
            k8s_cluster_name,
            k8s_container_name,
            k8s_namespace_name,
            k8s_pod_name
          ) (
            predict_linear(
              container_memory_working_set_By{
                k8s_cluster_name="msm-tam-lab-cluster",
                k8s_namespace_name="demo"
              }[3m],
              600
            )
          )
          /
          max by (
            k8s_cluster_name,
            k8s_container_name,
            k8s_namespace_name,
            k8s_pod_name
          ) (
            k8s_container_memory_limit_By{
              k8s_cluster_name="msm-tam-lab-cluster",
              k8s_namespace_name="demo"
            }
          )
        EOT
      }

      rules = [{
        condition = {
          condition_type = "MORE_THAN_OR_EQUALS"
          threshold      = 100
          for_over_pct   = 100
          of_the_last    = "1_MINUTE"
        }

        override = {
          priority = "P2"
        }
      }]

      missing_values = {
        replace_with_zero = false
      }

      no_data_policy = {
        state = "NO_DATA"
      }
    }
  }
}
