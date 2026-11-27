param([string]$ServerIp = '127.0.0.1')
$ErrorActionPreference = 'Stop'
$tlsDir = Join-Path $PSScriptRoot '../tls'
New-Item -ItemType Directory -Force -Path $tlsDir | Out-Null
if (Test-Path (Join-Path $tlsDir 'server.key')) { throw 'TLS files already exist. Preserve them before generating replacements.' }
$hash = [System.Security.Cryptography.HashAlgorithmName]::SHA256
$padding = [System.Security.Cryptography.RSASignaturePadding]::Pkcs1
$rootKey = [System.Security.Cryptography.RSA]::Create(3072)
$rootRequest = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=Assets Local HTTPS CA', $rootKey, $hash, $padding)
$rootRequest.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true, $false, 0, $true))
$rootRequest.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new([System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyCertSign, $true))
$rootRequest.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509SubjectKeyIdentifierExtension]::new($rootRequest.PublicKey, $false))
$start = [DateTimeOffset]::UtcNow.AddMinutes(-10)
$rootCert = $rootRequest.CreateSelfSigned($start, $start.AddYears(5))
$serverKey = [System.Security.Cryptography.RSA]::Create(3072)
$serverRequest = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new("CN=$ServerIp", $serverKey, $hash, $padding)
$san = [System.Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
$san.AddDnsName('localhost')
$san.AddIpAddress([System.Net.IPAddress]::Parse($ServerIp))
$san.AddIpAddress([System.Net.IPAddress]::Parse('127.0.0.1'))
$serverRequest.CertificateExtensions.Add($san.Build())
$serverRequest.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false, $false, 0, $true))
$serverRequest.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new(([System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature -bor [System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyEncipherment), $true))
$purposes = [System.Security.Cryptography.OidCollection]::new()
$purposes.Add([System.Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1')) | Out-Null
$serverRequest.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($purposes, $true))
$serial = [System.Security.Cryptography.RandomNumberGenerator]::GetBytes(16)
$serial[0] = $serial[0] -band 0x7f
$serverCert = $serverRequest.Create($rootCert, $start, $start.AddDays(365), $serial)
[System.IO.File]::WriteAllText((Join-Path $tlsDir 'server.crt'), $serverCert.ExportCertificatePem())
[System.IO.File]::WriteAllText((Join-Path $tlsDir 'server.key'), $serverKey.ExportPkcs8PrivateKeyPem())
[System.IO.File]::WriteAllText((Join-Path $tlsDir 'local-ca.crt'), $rootCert.ExportCertificatePem())
[System.IO.File]::WriteAllBytes((Join-Path $tlsDir 'local-ca.cer'), $rootCert.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Cert))
Import-Certificate -FilePath (Join-Path $tlsDir 'local-ca.cer') -CertStoreLocation Cert:\CurrentUser\Root | Select-Object Subject, Thumbprint, NotAfter
$rootKey.Dispose()
$serverKey.Dispose()
$serverCert.Dispose()
$rootCert.Dispose()
