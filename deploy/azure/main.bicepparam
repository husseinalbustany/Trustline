// Parameters for main.bicep. No secrets here: the database administrator's
// password is passed on the command line from the vault (README, step 3).
using 'main.bicep'

param prefix = 'trustline'
param nameSuffix = 'CHANGEME'
param vaultName = 'CHANGE-ME'
param imageTag = 'CHANGE-ME'
param publicHostName = 'trustline.example.com'
param appServiceSku = 'P0v3'
param postgresSku = 'Standard_B2s'
param postgresTier = 'Burstable'
param postgresBackupDays = 35
param postgresGeoRedundantBackup = true
param smtpHost = ''
param smtpUser = ''
param mailFromAddress = ''
param postgresAdminPassword = readEnvironmentVariable('TRUSTLINE_PG_ADMIN_PASSWORD')
