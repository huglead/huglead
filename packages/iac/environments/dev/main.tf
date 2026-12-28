locals {
  name = "huglead-dev"

  worktree_web_origins = [for offset in range(100, 1000) : "http://localhost:${var.dev_port_base + offset}"]
  cors_allowed_origins = concat(["http://localhost:${var.dev_port_base}"], var.cors_allowed_origins, local.worktree_web_origins)

  kv_namespaces = {
    "CACHE" = "cache"
  }

  queues = ["jobs", "jobs-dlq"]

  demo_files = {
    "demo-desktop-poster.a73fbd8c.jpg"  = "image/jpeg"
    "demo-desktop-poster.eac895f9.avif" = "image/avif"
    "demo-desktop-still.60c89705.jpg"   = "image/jpeg"
    "demo-desktop-still.88c477ff.avif"  = "image/avif"
    "demo-desktop.c5c9d135.mp4"         = "video/mp4"
    "demo-phone-poster.832c2329.avif"   = "image/avif"
    "demo-phone-poster.bc4b923c.jpg"    = "image/jpeg"
    "demo-phone-still.18ff6230.jpg"     = "image/jpeg"
    "demo-phone-still.f175c7d0.avif"    = "image/avif"
    "demo-phone.877a4924.mp4"           = "video/mp4"
  }
}

module "static_assets" {
  source = "../../modules/r2-static-assets"

  providers = {
    aws.r2 = aws.r2
  }

  cloudflare_account_id = var.cloudflare_account_id
  cloudflare_zone_id    = var.cloudflare_zone_id
  environment           = "dev"
  cdn_hostname          = var.cdn_hostname
  cors_allowed_origins  = local.cors_allowed_origins
  assets = merge({
    "email/logo.png" = {
      source_path  = "${path.module}/../../assets/email/logo.png"
      content_type = "image/png"
    }
    "images/og.jpg" = {
      source_path  = "${path.module}/../../assets/images/og.jpg"
      content_type = "image/jpeg"
    }
    }, {
    for name, content_type in local.demo_files : "demo/${name}" => {
      source_path  = "${path.module}/../../assets/demo/${name}"
      content_type = content_type
    }
  })
}

module "turnstile" {
  source = "../../modules/turnstile"

  cloudflare_account_id = var.cloudflare_account_id
  name                  = local.name
  domains               = ["localhost"]
}

module "database" {
  source = "../../modules/d1-database"

  cloudflare_account_id = var.cloudflare_account_id
  name                  = local.name
}

module "kv" {
  source = "../../modules/workers-kv"

  cloudflare_account_id = var.cloudflare_account_id
  name_prefix           = local.name
  namespaces            = local.kv_namespaces
}

module "queues" {
  source = "../../modules/queues"

  cloudflare_account_id = var.cloudflare_account_id
  name_prefix           = local.name
  queues                = local.queues
}
