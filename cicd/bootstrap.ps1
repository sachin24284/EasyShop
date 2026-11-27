# Starts SonarQube, creates a token for Jenkins, then starts Jenkins.
# Run from PowerShell:  .\cicd\bootstrap.ps1
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if (-not (Test-Path .env)) { Copy-Item .env.example .env; Write-Host 'Created cicd/.env - fill in DOCKERHUB_TOKEN, GITHUB_PAT and GMAIL_APP_PASSWORD, then run again.'; exit 0 }

docker compose -f docker-compose.cicd.yml up -d sonarqube
Write-Host 'Waiting for SonarQube (first start takes 1-3 minutes)...'
for ($i = 0; $i -lt 60; $i++) {
  try { if ((Invoke-RestMethod http://localhost:9000/api/system/status).status -eq 'UP') { break } } catch {}
  Start-Sleep 5
}

$auth = @{ Authorization = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes('admin:admin')) }
try {
  $tok = Invoke-RestMethod -Method Post -Uri http://localhost:9000/api/user_tokens/generate -Headers $auth -Body @{ name = "jenkins-$(Get-Date -Format yyyyMMddHHmmss)" }
  (Get-Content .env) -replace '^SONAR_TOKEN=.*', "SONAR_TOKEN=$($tok.token)" | Set-Content .env
  Write-Host 'SonarQube token created and saved to cicd/.env'
} catch {
  Write-Host 'Could not create a token with admin/admin (password already changed?).'
  Write-Host 'Create one in SonarQube (My Account > Security) and paste it into SONAR_TOKEN in cicd/.env.'
}

docker compose -f docker-compose.cicd.yml up -d --build jenkins
Write-Host ''
Write-Host 'Jenkins:    http://localhost:8081   (admin / value of JENKINS_ADMIN_PASSWORD)'
Write-Host 'SonarQube:  http://localhost:9000   (admin / admin, change the password when asked)'
