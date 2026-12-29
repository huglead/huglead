resource "cloudflare_dns_record" "this" {
  for_each = var.records

  zone_id = var.zone_id
  name    = each.value.name
  type    = each.value.type
  ttl     = 1
  proxied = false
  content = each.value.content
  comment = "Terraform-managed (packages/iac/modules/dns-records). A dashboard edit is reverted on the next apply"
}
