variable "zone_id" {
  type        = string
  description = "Cloudflare zone ID that owns every record in var.records (the huglead.com zone). Every environment shares the zone, so each record name belongs to exactly one environment's records map; listing a name in both makes the second apply fail on a duplicate record."

  validation {
    condition     = can(regex("^[0-9a-f]{32}$", var.zone_id))
    error_message = "zone_id must be your 32-character hex Cloudflare zone ID."
  }
}

variable "records" {
  type = map(object({
    name    = string
    type    = string
    content = string
  }))

  description = "Plain DNS records to create, keyed by a stable id, because renaming a key replaces its record. `name` is the full record name including the zone (e.g. \"docs.huglead.com\"), the form Cloudflare provider v5 stores, so a re-plan shows no drift. TXT `content` is quoted (\"\\\"value\\\"\" in HCL), the form Cloudflare recommends and returns. Every record gets ttl = 1 (automatic) and is DNS-only (unproxied). Hostnames served by a Worker belong in the worker-domains module instead, which owns their proxied record itself, and DMARC policies in the dmarc module. The zone's other records are managed outside Terraform."

  validation {
    condition     = alltrue([for key, record in var.records : can(regex("^[a-z0-9_-]+(\\.[a-z0-9_-]+)+$", record.name))])
    error_message = "Every record name must be a full lowercase hostname including the zone, with no scheme, path or trailing dot (e.g. \"docs.huglead.com\")."
  }

  validation {
    condition     = alltrue([for key, record in var.records : contains(["A", "AAAA", "CNAME", "TXT"], record.type)])
    error_message = "Every record type must be one of: A, AAAA, CNAME, TXT."
  }

  validation {
    condition     = alltrue([for key, record in var.records : length(trimspace(record.content)) > 0])
    error_message = "Every record needs non-empty content."
  }

  validation {
    condition     = alltrue([for key, record in var.records : record.type != "TXT" || can(regex("^\".*\"$", record.content))])
    error_message = "TXT content must be wrapped in double quotes (\"\\\"value\\\"\" in HCL)."
  }
}
