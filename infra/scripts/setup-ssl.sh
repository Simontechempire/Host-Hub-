#!/bin/bash
# Host Hub - Real SSL with Let's Encrypt (Free HTTPS)
# 1. Buy domain hosthub.com
# 2. In domain DNS, add A record: @ -> YOUR_VPS_IP
# 3. Add A record: * -> YOUR_VPS_IP (for *.hosthub.com)
# 4. Run this script

# Copy nginx config
cp infra/nginx/hosthub.conf /etc/nginx/sites-available/hosthub
ln -sf /etc/nginx/sites-available/hosthub /etc/nginx/sites-enabled/hosthub
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

# Get FREE SSL
certbot --nginx -d hosthub.com -d www.hosthub.com -d *.hosthub.com --agree-tos --non-interactive --email you@hosthub.com || \
certbot --nginx -d hosthub.com -d www.hosthub.com --agree-tos --non-interactive --email you@hosthub.com

echo "HTTPS is live: https://hosthub.com"
