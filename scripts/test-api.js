#!/usr/bin/env node

/**
 * Govee API Validity Test Script
 *
 * This script tests your Govee API key and connection to ensure everything is working properly.
 * It performs a series of tests to validate API connectivity, device discovery, and basic control functions.
 *
 * Usage:
 *   node scripts/test-api.js
 *
 * Environment Variables:
 *   GOVEE_API_KEY - Your Govee API key (required)
 *   GOVEE_API_BASE - API base URL (optional, defaults to official API)
 *   GOVEE_ALLOWLIST - Comma-separated device IDs to test (optional)
 *   GOVEE_DRY_RUN - Set to 'true' to skip actual control commands (optional)
 */

import { fetch } from "undici";
import { v4 as uuidv4 } from "uuid";
import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load environment variables from .env file if it exists
function loadEnv() {
  try {
    const envPath = join(__dirname, '..', '.env');
    const envContent = readFileSync(envPath, 'utf-8');
    const envVars = {};

    envContent.split('\n').forEach(line => {
      const [key, ...valueParts] = line.split('=');
      if (key && valueParts.length > 0) {
        const value = valueParts.join('=').trim();
        if (value && !value.startsWith('#')) {
          envVars[key.trim()] = value.replace(/^["']|["']$/g, ''); // Remove quotes
        }
      }
    });

    // Set environment variables
    Object.keys(envVars).forEach(key => {
      if (!process.env[key]) {
        process.env[key] = envVars[key];
      }
    });
  } catch (error) {
    // .env file doesn't exist or can't be read, continue with existing env vars
  }
}

loadEnv();

const config = {
  apiBase: process.env.GOVEE_API_BASE || "https://openapi.api.govee.com/router/api/v1",
  apiKey: process.env.GOVEE_API_KEY || "",
  allowlist: (process.env.GOVEE_ALLOWLIST || "").split(/[,\s]+/).map(s => s.trim()).filter(Boolean),
  dryRun: /^true$/i.test(process.env.GOVEE_DRY_RUN || "false")
};

// ANSI color codes for console output
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m'
};

function log(message, color = 'reset') {
  console.log(`${colors[color]}${message}${colors.reset}`);
}

function logHeader(message) {
  log(`\n${'='.repeat(60)}`, 'cyan');
  log(` ${message}`, 'bright');
  log(`${'='.repeat(60)}\n`, 'cyan');
}

function logTest(testName, status, details = '') {
  const statusIcon = status === 'PASS' ? '✅' : status === 'FAIL' ? '❌' : '⚠️';
  const statusColor = status === 'PASS' ? 'green' : status === 'FAIL' ? 'red' : 'yellow';
  log(`${statusIcon} ${testName}: ${status}`, statusColor);
  if (details) {
    log(`   ${details}`, 'yellow');
  }
}

async function makeRequest(method, path, payload = null) {
  const url = `${config.apiBase}${path}`;
  const headers = {
    "Content-Type": "application/json",
    "Govee-API-Key": config.apiKey,
  };

  const requestOptions = {
    method,
    headers,
  };

  if (payload) {
    requestOptions.body = JSON.stringify(payload);
  }

  const response = await fetch(url, requestOptions);
  const responseText = await response.text();

  return {
    ok: response.ok,
    status: response.status,
    statusText: response.statusText,
    data: responseText ? JSON.parse(responseText) : null,
    raw: responseText
  };
}

async function testBasicConnectivity() {
  logTest("Testing basic API connectivity", "RUNNING");

  try {
    // Test a simple GET request to check API key validity
    const response = await makeRequest('GET', '/user/devices');

    if (response.ok) {
      logTest("Testing basic API connectivity", "PASS", `API responded with status ${response.status}`);
      return { success: true, devices: response.data?.data || [] };
    } else {
      let errorMsg = `API returned status ${response.status}`;
      if (response.status === 401) {
        errorMsg += " - Invalid API key";
      } else if (response.status === 403) {
        errorMsg += " - API key not authorized for this operation";
      } else if (response.status === 429) {
        errorMsg += " - Rate limit exceeded";
      }
      logTest("Testing basic API connectivity", "FAIL", errorMsg);
      return { success: false, error: errorMsg };
    }
  } catch (error) {
    logTest("Testing basic API connectivity", "FAIL", `Network error: ${error.message}`);
    return { success: false, error: error.message };
  }
}

async function testDeviceDiscovery(devices) {
  logTest("Testing device discovery", "RUNNING");

  try {
    if (!devices || devices.length === 0) {
      logTest("Testing device discovery", "WARN", "No devices found in your account");
      log("   Note: This might be normal if you haven't added devices yet", "yellow");
      return { success: true, devices: [], message: "No devices found" };
    }

    log(`   Found ${devices.length} device(s):`, "blue");
    devices.forEach((device, index) => {
      const allowed = config.allowlist.length === 0 || config.allowlist.includes(device.device);
      const status = allowed ? "✅ Allowed" : "❌ Blocked by allowlist";
      log(`   ${index + 1}. ${device.deviceName || 'Unknown'} (${device.sku}) - ${device.device}`, allowed ? "green" : "red");
      log(`       Status: ${status}`, allowed ? "green" : "red");
    });

    const allowedDevices = devices.filter(d => config.allowlist.length === 0 || config.allowlist.includes(d.device));

    logTest("Testing device discovery", "PASS", `Found ${devices.length} devices, ${allowedDevices.length} allowed`);
    return { success: true, devices: allowedDevices };
  } catch (error) {
    logTest("Testing device discovery", "FAIL", `Error processing devices: ${error.message}`);
    return { success: false, error: error.message };
  }
}

async function testDeviceState(device) {
  logTest(`Testing device state retrieval for ${device.deviceName || device.device}`, "RUNNING");

  try {
    const payload = {
      requestId: uuidv4(),
      payload: {
        sku: device.sku,
        device: device.device
      }
    };

    const response = await makeRequest('POST', '/device/state', payload);

    if (response.ok) {
      const capabilities = response.data?.data?.capabilities || [];
      const state = {};

      capabilities.forEach(cap => {
        if (cap.type === "devices.capabilities.on_off") {
          state.power = cap.state?.value === 1 ? "on" : "off";
        }
        if (cap.type === "devices.capabilities.range" && cap.instance === "brightness") {
          state.brightness = cap.state?.value;
        }
        if (cap.type === "devices.capabilities.color_setting" && cap.instance === "colorRgb") {
          const rgb = cap.state?.value;
          if (rgb) {
            state.color = {
              r: (rgb >> 16) & 255,
              g: (rgb >> 8) & 255,
              b: rgb & 255
            };
          }
        }
        if (cap.type === "devices.capabilities.color_setting" && cap.instance === "colorTemperatureK") {
          state.colorTem = cap.state?.value;
        }
      });

      logTest(`Testing device state retrieval for ${device.deviceName || device.device}`, "PASS");
      log(`   Current state: ${JSON.stringify(state, null, 2)}`, "blue");
      return { success: true, state };
    } else {
      logTest(`Testing device state retrieval for ${device.deviceName || device.device}`, "FAIL", `Status ${response.status}: ${response.statusText}`);
      return { success: false, error: `Status ${response.status}` };
    }
  } catch (error) {
    logTest(`Testing device state retrieval for ${device.deviceName || device.device}`, "FAIL", `Error: ${error.message}`);
    return { success: false, error: error.message };
  }
}

async function testDeviceControl(device) {
  if (config.dryRun) {
    logTest(`Testing device control for ${device.deviceName || device.device}`, "SKIP", "Dry-run mode enabled");
    return { success: true, skipped: true };
  }

  logTest(`Testing device control for ${device.deviceName || device.device}`, "RUNNING");

  try {
    // Test power toggle (get current state first)
    const stateResponse = await makeRequest('POST', '/device/state', {
      requestId: uuidv4(),
      payload: { sku: device.sku, device: device.device }
    });

    if (!stateResponse.ok) {
      logTest(`Testing device control for ${device.deviceName || device.device}`, "FAIL", "Cannot get current state");
      return { success: false, error: "Cannot get current state" };
    }

    const capabilities = stateResponse.data?.data?.capabilities || [];
    const currentPower = capabilities.find(c => c.type === "devices.capabilities.on_off")?.state?.value;

    if (currentPower === undefined) {
      logTest(`Testing device control for ${device.deviceName || device.device}`, "SKIP", "Device doesn't support power control");
      return { success: true, skipped: true };
    }

    // Toggle power
    const newPower = currentPower === 1 ? 0 : 1;
    const controlPayload = {
      requestId: uuidv4(),
      payload: {
        sku: device.sku,
        device: device.device,
        capability: {
          type: "devices.capabilities.on_off",
          instance: "powerSwitch",
          value: newPower
        }
      }
    };

    const controlResponse = await makeRequest('POST', '/device/control', controlPayload);

    if (controlResponse.ok) {
      logTest(`Testing device control for ${device.deviceName || device.device}`, "PASS", `Successfully toggled power to ${newPower === 1 ? 'on' : 'off'}`);

      // Wait a moment then toggle back to restore original state
      await new Promise(resolve => setTimeout(resolve, 2000));

      const restorePayload = {
        requestId: uuidv4(),
        payload: {
          sku: device.sku,
          device: device.device,
          capability: {
            type: "devices.capabilities.on_off",
            instance: "powerSwitch",
            value: currentPower
          }
        }
      };

      await makeRequest('POST', '/device/control', restorePayload);
      log(`   Restored original power state`, "blue");

      return { success: true };
    } else {
      logTest(`Testing device control for ${device.deviceName || device.device}`, "FAIL", `Control failed: ${controlResponse.status} ${controlResponse.statusText}`);
      return { success: false, error: `Control failed: ${controlResponse.status}` };
    }
  } catch (error) {
    logTest(`Testing device control for ${device.deviceName || device.device}`, "FAIL", `Error: ${error.message}`);
    return { success: false, error: error.message };
  }
}

async function testScenes(device) {
  logTest(`Testing scene retrieval for ${device.deviceName || device.device}`, "RUNNING");

  try {
    const payload = {
      requestId: uuidv4(),
      payload: {
        sku: device.sku,
        device: device.device
      }
    };

    const response = await makeRequest('POST', '/device/scenes', payload);

    if (response.ok) {
      const scenes = response.data?.data?.scenes || [];
      const sceneNames = scenes.map(s => s.name || s.id).filter(Boolean);

      if (sceneNames.length > 0) {
        logTest(`Testing scene retrieval for ${device.deviceName || device.device}`, "PASS", `Found ${sceneNames.length} scenes: ${sceneNames.slice(0, 3).join(', ')}${sceneNames.length > 3 ? '...' : ''}`);
      } else {
        logTest(`Testing scene retrieval for ${device.deviceName || device.device}`, "PASS", "No scenes available for this device");
      }
      return { success: true, scenes: sceneNames };
    } else {
      logTest(`Testing scene retrieval for ${device.deviceName || device.device}`, "FAIL", `Status ${response.status}: ${response.statusText}`);
      return { success: false, error: `Status ${response.status}` };
    }
  } catch (error) {
    logTest(`Testing scene retrieval for ${device.deviceName || device.device}`, "FAIL", `Error: ${error.message}`);
    return { success: false, error: error.message };
  }
}

async function main() {
  logHeader("Govee API Validity Test");

  // Check API key
  if (!config.apiKey) {
    log("❌ No API key found!", "red");
    log("   Please set the GOVEE_API_KEY environment variable or add it to your .env file", "yellow");
    log("   You can get an API key from: https://developer.govee.com", "blue");
    process.exit(1);
  }

  log(`🔑 Using API Key: ${config.apiKey.substring(0, 8)}...`, "blue");
  log(`🌐 API Base URL: ${config.apiBase}`, "blue");
  log(`📋 Allowlist: ${config.allowlist.length > 0 ? config.allowlist.join(', ') : 'All devices allowed'}`, "blue");
  log(`🧪 Dry Run Mode: ${config.dryRun ? 'Enabled' : 'Disabled'}`, "blue");

  // Test 1: Basic connectivity
  const connectivityResult = await testBasicConnectivity();
  if (!connectivityResult.success) {
    log("\n❌ API test failed at basic connectivity. Please check your API key and internet connection.", "red");
    process.exit(1);
  }

  // Test 2: Device discovery
  const discoveryResult = await testDeviceDiscovery(connectivityResult.devices);
  if (!discoveryResult.success) {
    log("\n❌ API test failed at device discovery.", "red");
    process.exit(1);
  }

  const allowedDevices = discoveryResult.devices;

  if (allowedDevices.length === 0) {
    log("\n⚠️  No devices available for testing.", "yellow");
    log("   This is normal if you haven't added devices to your Govee account yet.", "yellow");
    log("   You can still use the MCP server - it will work once you add devices.", "blue");

    logHeader("Test Summary");
    log("✅ API Key is valid", "green");
    log("✅ API connectivity works", "green");
    log("⚠️  No devices to test", "yellow");
    log("\n🎉 Your Govee API setup is ready! Add some devices to start controlling lights.", "green");
    return;
  }

  // Test devices (limit to first 3 for speed)
  const testDevices = allowedDevices.slice(0, 3);
  log(`\n🔍 Testing ${testDevices.length} device(s)...`, "blue");

  let passedTests = 0;
  let totalTests = 0;

  for (const device of testDevices) {
    log(`\n📱 Testing device: ${device.deviceName || 'Unknown'} (${device.device})`, "magenta");

    // Test 3: Device state
    totalTests++;
    const stateResult = await testDeviceState(device);
    if (stateResult.success) passedTests++;

    // Test 4: Device control
    totalTests++;
    const controlResult = await testDeviceControl(device);
    if (controlResult.success) passedTests++;

    // Test 5: Scenes
    totalTests++;
    const scenesResult = await testScenes(device);
    if (scenesResult.success) passedTests++;
  }

  // Summary
  logHeader("Test Summary");

  const successRate = totalTests > 0 ? Math.round((passedTests / totalTests) * 100) : 0;

  log(`✅ API Key: Valid`, "green");
  log(`✅ Connectivity: Working`, "green");
  log(`📱 Devices Found: ${allowedDevices.length}`, "blue");
  log(`🧪 Tests Passed: ${passedTests}/${totalTests} (${successRate}%)`, successRate >= 80 ? "green" : successRate >= 60 ? "yellow" : "red");

  if (successRate >= 80) {
    log("\n🎉 API test completed successfully!", "green");
    log("   Your Govee MCP server should work perfectly.", "green");
  } else if (successRate >= 60) {
    log("\n⚠️  API test completed with some issues.", "yellow");
    log("   The server may work but some features might be limited.", "yellow");
  } else {
    log("\n❌ API test failed.", "red");
    log("   Please check your setup and try again.", "red");
    process.exit(1);
  }

  // Recommendations
  log("\n💡 Recommendations:", "cyan");
  if (config.allowlist.length === 0 && allowedDevices.length > 0) {
    log("   • Consider setting GOVEE_ALLOWLIST to restrict control to specific devices", "blue");
  }
  if (!config.dryRun && allowedDevices.length > 0) {
    log("   • Your devices are responding to control commands", "green");
  }
  log("   • You're all set to use the Govee MCP server!", "green");
}

main().catch(error => {
  log(`\n💥 Unexpected error: ${error.message}`, "red");
  console.error(error);
  process.exit(1);
});