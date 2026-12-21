#!/usr/bin/env node

/**
 * Govee Server Quick Setup Script
 * Run this to get your Govee MCP server up and running quickly
 */

import { execSync } from 'child_process';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..', '..');

console.log('🚀 Govee MCP Server Quick Setup\n');

// Check if .env exists
const envPath = join(rootDir, '.env');
if (!existsSync(envPath)) {
  console.log('📝 Creating .env file...');
  const envTemplate = `# Govee MCP Server Configuration

# Required: Your Govee API Key from https://developer.govee.com/
GOVEE_API_KEY=your-api-key-here

# Optional: Comma-separated list of allowed device IDs (leave empty to allow all)
GOVEE_ALLOWLIST=

# Optional: API base URL (default: https://openapi.api.govee.com/router/api/v1)
GOVEE_API_BASE=https://openapi.api.govee.com/router/api/v1

# Optional: Rate limiting (requests per second, default: 5)
GOVEE_RATE_RPS=5

# Optional: Batch window for command coalescing (milliseconds, default: 120)
GOVEE_BATCH_WINDOW_MS=120

# Optional: Enable dry-run mode for testing (default: false)
GOVEE_DRY_RUN=false

# Optional: Log level (default: info)
LOG_LEVEL=info
`;
  writeFileSync(envPath, envTemplate);
  console.log('✅ Created .env file - please edit it with your API key\n');
} else {
  console.log('ℹ️  .env file already exists\n');
}

// Install dependencies
console.log('📦 Installing dependencies...');
try {
  execSync('npm install', { cwd: rootDir, stdio: 'inherit' });
  console.log('✅ Dependencies installed\n');
} catch (error) {
  console.error('❌ Failed to install dependencies:', error.message);
  process.exit(1);
}

// Build the project
console.log('🔨 Building the project...');
try {
  execSync('npm run build', { cwd: rootDir, stdio: 'inherit' });
  console.log('✅ Build completed\n');
} catch (error) {
  console.error('❌ Build failed:', error.message);
  process.exit(1);
}

// Run tests
console.log('🧪 Running tests...');
try {
  execSync('npm test', { cwd: rootDir, stdio: 'inherit' });
  console.log('✅ Tests passed\n');
} catch (error) {
  console.log('⚠️  Some tests failed - check the output above\n');
}

// Build UI apps
console.log('🎨 Building UI apps...');
try {
  execSync('npm run build', { cwd: join(rootDir, 'ui-apps'), stdio: 'inherit' });
  console.log('✅ UI apps built\n');
} catch (error) {
  console.log('⚠️  UI build failed - some UI features may not work\n');
}

console.log('🎉 Setup complete!');
console.log('\n📋 Next steps:');
console.log('1. Edit .env file with your Govee API key');
console.log('2. Run: npm start');
console.log('3. Configure your MCP client (Claude Desktop, etc.)');
console.log('\n📖 For detailed setup instructions, see README.md');
console.log('\n💡 Pro tip: Use the @govee-server-master agent in VS Code for development help!');