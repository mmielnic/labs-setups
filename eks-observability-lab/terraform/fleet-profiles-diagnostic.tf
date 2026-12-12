variable "profiles_diagnostic_enabled" {
  description = "Temporarily enable remote profile diagnostics on one Agent"
  type        = bool
  default     = false
}

resource "coralogix_configuration_group" "profiles_diagnostic" {
  name           = "eks-lab-profiles-diagnostic"
  description    = "Inspect profile resource attributes before Coralogix export"
  priority_order = 1

  family = {
    active = var.profiles_diagnostic_enabled

    raw = {
      metadata = {}

      remote_configurations = [
        {
          name = "Profiles diagnostic"

          raw_configuration = file(
            "${path.module}/../coralogix/fleet-management/profiles-diagnostic.yaml"
          )

          agent_selector = {
            attributes = {
              "cx.cluster.name" = "msm-tam-lab-cluster"
              "cx.agent.type"   = "agent"
              "k8s.pod.name"    = "coralogix-opentelemetry-agent-p9g68"
            }
          }
        }
      ]
    }
  }
}
