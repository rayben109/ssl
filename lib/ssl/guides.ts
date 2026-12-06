/**
 * Installation guides for certificates issued by the generator.
 *
 * The generator gives four files (see components/ssl/ssl-generator-section.tsx):
 *   certificate.crt  the site certificate
 *   private.key      the RSA private key
 *   ca_bundle.crt    the Let's Encrypt intermediate certificate(s)
 *   fullchain.crt    certificate.crt + ca_bundle.crt in one file
 *
 * Text in `backticks` renders as inline code.
 */

export type GuideStep = {
  title: string
  body?: string
  code?: { label?: string; text: string }
}

export type Guide = {
  slug: string
  name: string
  icon: "layout" | "globe" | "panel" | "server" | "shield" | "cloud"
  /** One line for the card on the generator page. */
  summary: string
  /** Who this guide is for. */
  intro: string
  /** Files from the download this platform needs. */
  files: string[]
  steps: GuideStep[]
  troubleshooting: { problem: string; fix: string }[]
}

export const guides: Guide[] = [
  {
    slug: "cpanel",
    name: "cPanel",
    icon: "layout",
    summary: "Paste the certificate, private key and CA bundle in SSL/TLS → Manage SSL Sites.",
    intro: "For shared hosting that uses cPanel. You only copy and paste: no server access needed.",
    files: ["certificate.crt", "private.key", "ca_bundle.crt"],
    steps: [
      {
        title: "Open the SSL/TLS manager",
        body: "Sign in to cPanel and open **Security → SSL/TLS**. Under “Install and Manage SSL for your site (HTTPS)”, click **Manage SSL sites**.",
      },
      {
        title: "Choose your domain",
        body: "In “Install an SSL Website”, pick the domain from the **Domain** list. For a wildcard certificate, pick the main domain.",
      },
      {
        title: "Paste the three fields",
        body: "Paste the contents of `certificate.crt` into **Certificate (CRT)**, `private.key` into **Private Key (KEY)** and `ca_bundle.crt` into **Certificate Authority Bundle (CABUNDLE)**. Include the `-----BEGIN` and `-----END` lines.",
      },
      {
        title: "Install",
        body: "Click **Install Certificate**. cPanel checks that the key matches the certificate and shows a success message.",
      },
      {
        title: "Send visitors to HTTPS",
        body: "Open **Domains**, and turn on **Force HTTPS Redirect** for the domain.",
      },
    ],
    troubleshooting: [
      {
        problem: "“The certificate does not match the private key”",
        fix: "The key and certificate are from different generations. Use the `private.key` downloaded together with this `certificate.crt`.",
      },
      {
        problem: "AutoSSL replaced my certificate",
        fix: "Some hosts run AutoSSL, which can overwrite a manually installed certificate. Exclude the domain in **SSL/TLS Status**, or ask your host.",
      },
    ],
  },
  {
    slug: "hostinger",
    name: "Hostinger",
    icon: "globe",
    summary: "Install a custom SSL in hPanel’s Security → SSL section by pasting the three fields.",
    intro: "For websites hosted on Hostinger, managed from hPanel.",
    files: ["certificate.crt", "private.key", "ca_bundle.crt"],
    steps: [
      {
        title: "Open the SSL section",
        body: "In hPanel, open **Websites**, click **Dashboard** (or **Manage**) next to your site, then go to **Security → SSL**.",
      },
      {
        title: "Remove the existing certificate if there is one",
        body: "Hostinger installs one certificate per domain. If a free certificate is already active, uninstall it from the same page first.",
      },
      {
        title: "Choose a custom certificate",
        body: "Click **Install SSL**, choose your domain, and pick **Custom** as the SSL type.",
      },
      {
        title: "Paste the three fields",
        body: "Paste `certificate.crt` into **Certificate (CRT)**, `private.key` into **Private key (KEY)** and `ca_bundle.crt` into **CA bundle (CA)**. Include the `-----BEGIN` and `-----END` lines.",
      },
      {
        title: "Install and force HTTPS",
        body: "Click **Install**. Activation can take a few minutes. Then turn on **Force HTTPS** on the same page.",
      },
    ],
    troubleshooting: [
      {
        problem: "There is no custom SSL option",
        fix: "Custom certificates aren’t offered on every plan, and the menus change from time to time. Ask Hostinger support to install the files for you.",
      },
    ],
  },
  {
    slug: "plesk",
    name: "Plesk",
    icon: "panel",
    summary: "Add the certificate under SSL/TLS Certificates, then select it in Hosting Settings.",
    intro: "For servers and hosting accounts managed with Plesk Obsidian.",
    files: ["certificate.crt", "private.key", "ca_bundle.crt"],
    steps: [
      {
        title: "Open SSL/TLS Certificates",
        body: "Go to **Websites & Domains**, find your domain and click **SSL/TLS Certificates**.",
      },
      {
        title: "Upload the certificate",
        body: "Click **Advanced Settings**, then **Add SSL/TLS Certificate**. Give it a name, e.g. the domain and the date.",
      },
      {
        title: "Paste the three fields",
        body: "In “Upload the certificate as text”, paste `private.key` into **Private key**, `certificate.crt` into **Certificate** and `ca_bundle.crt` into **CA certificate**. Click **Upload Certificate**.",
      },
      {
        title: "Use it for the site",
        body: "Open **Hosting & DNS → Hosting Settings**, make sure **SSL/TLS support** is on, choose the new certificate under **Certificate**, and click **OK**.",
      },
      {
        title: "Send visitors to HTTPS",
        body: "On the same page, turn on **Permanent SEO-safe 301 redirect from HTTP to HTTPS**.",
      },
    ],
    troubleshooting: [
      {
        problem: "The site still shows the old certificate",
        fix: "Check that the new certificate is the one selected in **Hosting Settings**. Uploading it alone doesn’t switch the site to it.",
      },
    ],
  },
  {
    slug: "apache",
    name: "Apache",
    icon: "server",
    summary: "Point SSLCertificateFile and SSLCertificateKeyFile at your files in the HTTPS virtual host.",
    intro: "For a server you manage yourself, running Apache 2.4 (Ubuntu/Debian paths shown; RHEL-based systems use httpd).",
    files: ["fullchain.crt", "private.key"],
    steps: [
      {
        title: "Copy the files to the server",
        body: "Upload `fullchain.crt` and `private.key`, then move them into place and lock down the key so only root can read it.",
        code: {
          text: `sudo mkdir -p /etc/ssl/example.com
sudo mv fullchain.crt private.key /etc/ssl/example.com/
sudo chmod 600 /etc/ssl/example.com/private.key`,
        },
      },
      {
        title: "Enable the SSL module",
        code: { text: "sudo a2enmod ssl" },
      },
      {
        title: "Configure the HTTPS virtual host",
        body: "Edit your site’s config, for example `/etc/apache2/sites-available/example.com-ssl.conf`. Apache 2.4.8 and later read the intermediate certificates from `fullchain.crt`.",
        code: {
          label: "example.com-ssl.conf",
          text: `<VirtualHost *:443>
    ServerName example.com
    ServerAlias www.example.com
    DocumentRoot /var/www/example.com

    SSLEngine on
    SSLCertificateFile    /etc/ssl/example.com/fullchain.crt
    SSLCertificateKeyFile /etc/ssl/example.com/private.key
</VirtualHost>`,
        },
      },
      {
        title: "Redirect HTTP to HTTPS",
        body: "In the port 80 virtual host for the same domain:",
        code: {
          text: `<VirtualHost *:80>
    ServerName example.com
    ServerAlias www.example.com
    Redirect permanent / https://example.com/
</VirtualHost>`,
        },
      },
      {
        title: "Test and reload",
        body: "Enable the site, check the config, and reload Apache only if the test passes.",
        code: {
          text: `sudo a2ensite example.com-ssl
sudo apachectl configtest
sudo systemctl reload apache2`,
        },
      },
    ],
    troubleshooting: [
      {
        problem: "Browsers trust it but some apps or phones say “unable to verify”",
        fix: "The intermediate certificate is missing. Use `fullchain.crt`, not `certificate.crt`, in `SSLCertificateFile`. On Apache older than 2.4.8, keep `certificate.crt` there and add `SSLCertificateChainFile` pointing to `ca_bundle.crt`.",
      },
      {
        problem: "Apache won’t start after the change",
        fix: "Run `sudo apachectl configtest` and fix the line it names. A wrong file path or a key that doesn’t match the certificate are the usual causes.",
      },
    ],
  },
  {
    slug: "nginx",
    name: "Nginx",
    icon: "shield",
    summary: "Set ssl_certificate to fullchain.crt and ssl_certificate_key to private.key in your server block.",
    intro: "For a server you manage yourself, running Nginx.",
    files: ["fullchain.crt", "private.key"],
    steps: [
      {
        title: "Copy the files to the server",
        body: "Upload `fullchain.crt` and `private.key`, then move them into place and lock down the key.",
        code: {
          text: `sudo mkdir -p /etc/ssl/example.com
sudo mv fullchain.crt private.key /etc/ssl/example.com/
sudo chmod 600 /etc/ssl/example.com/private.key`,
        },
      },
      {
        title: "Configure the HTTPS server block",
        body: "Edit your site’s config, for example `/etc/nginx/sites-available/example.com`. Always use `fullchain.crt`: Nginx has no separate setting for the CA bundle.",
        code: {
          label: "/etc/nginx/sites-available/example.com",
          text: `server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name example.com www.example.com;

    ssl_certificate     /etc/ssl/example.com/fullchain.crt;
    ssl_certificate_key /etc/ssl/example.com/private.key;
    ssl_protocols       TLSv1.2 TLSv1.3;

    root /var/www/example.com;
}`,
        },
      },
      {
        title: "Redirect HTTP to HTTPS",
        code: {
          text: `server {
    listen 80;
    listen [::]:80;
    server_name example.com www.example.com;
    return 301 https://$host$request_uri;
}`,
        },
      },
      {
        title: "Test and reload",
        body: "Reload only if the test passes, so a mistake never takes the site down.",
        code: {
          text: `sudo nginx -t
sudo systemctl reload nginx`,
        },
      },
    ],
    troubleshooting: [
      {
        problem: "Some apps or phones say the certificate can’t be verified",
        fix: "`ssl_certificate` points to `certificate.crt`. Change it to `fullchain.crt` so the intermediate certificate is sent too.",
      },
      {
        problem: "“key values mismatch” when testing",
        fix: "The key and certificate are from different generations. Use the `private.key` downloaded together with this certificate.",
      },
    ],
  },
  {
    slug: "cloudflare",
    name: "Cloudflare",
    icon: "cloud",
    summary: "Install the certificate on your origin server, then set Cloudflare’s SSL mode to Full (strict).",
    intro:
      "For sites behind Cloudflare’s proxy (orange cloud). Visitors get Cloudflare’s own certificate; yours secures the connection from Cloudflare to your server.",
    files: ["certificate.crt", "private.key", "ca_bundle.crt", "fullchain.crt"],
    steps: [
      {
        title: "Install the certificate on your server",
        body: "Follow the guide for your host first — cPanel, Hostinger, Plesk, Apache or Nginx. Cloudflare can only use it once your server presents it.",
      },
      {
        title: "Verifying a domain whose DNS is on Cloudflare",
        body: "The generator verifies your domain with a DNS TXT record, so the proxy can stay on. When generating, add the `_acme-challenge` TXT record it shows in Cloudflare under **DNS → Records**.",
      },
      {
        title: "Set the encryption mode to Full (strict)",
        body: "In the Cloudflare dashboard, open your domain, go to **SSL/TLS → Overview** and choose **Full (strict)**. Cloudflare then checks your certificate on every request to your server.",
      },
      {
        title: "Turn on Always Use HTTPS",
        body: "Go to **SSL/TLS → Edge Certificates** and turn on **Always Use HTTPS**.",
      },
    ],
    troubleshooting: [
      {
        problem: "Error 526 “Invalid SSL certificate”",
        fix: "Cloudflare reached your server but didn’t accept its certificate: it’s missing, expired or for another hostname. Check your server’s install, or switch to **Full** temporarily while you fix it.",
      },
      {
        problem: "Too many redirects",
        fix: "The mode is set to **Flexible** while your server redirects to HTTPS. Use **Full (strict)**.",
      },
      {
        problem: "Can I upload this certificate to Cloudflare itself?",
        fix: "Uploading a custom edge certificate needs a paid Cloudflare Business or Enterprise plan, and isn’t needed for HTTPS to work. Full (strict) is the recommended setup.",
      },
    ],
  },
]

export function getGuide(slug: string) {
  return guides.find((g) => g.slug === slug)
}

/** What each downloaded file is, shown in “Before you start”. */
export const fileDescriptions: Record<string, string> = {
  "certificate.crt": "Your certificate",
  "private.key": "Your private key — keep it secret",
  "ca_bundle.crt": "The intermediate (CA bundle) certificate",
  "fullchain.crt": "Certificate and CA bundle in one file",
}
