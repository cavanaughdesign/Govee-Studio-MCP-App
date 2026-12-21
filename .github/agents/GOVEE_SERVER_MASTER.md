# Govee Server Master Agent — Usage Guide

## 🤖 **About the Agent**

The **Govee Server Master** is a specialized AI agent designed specifically for the Govee MCP smart lighting server. It combines deep knowledge of the project's architecture, Govee device capabilities, and MCP protocol with powerful development and operational tools.

## 🚀 **Getting Started**

### Activation
1. Restart VS Code or reload the window
2. Open the Chat view (`Ctrl+Shift+P` → "Chat: Open Chat")
3. Select `@govee-server-master` from the agent dropdown
4. Start with a natural language request


### Manual Test API - Troubleshooting
You can troubshoot API connectivity with this command in PowerShell:
```
Invoke-RestMethod -Uri 'https://openapi.api.govee.com/router/api/v1/user/devices' -Method Get -Headers @{
  'Govee-API-Key' = 'YOUR_GOVEE_API_KEY'
  'Content-Type' = 'application/json'
} | ConvertTo-Json -Depth 6
```

### Quick Start Commands
```
"Show me the current device list and their states"
"Create a relaxing evening lighting scene"
"Help me debug why my H6104 device isn't responding"
"Add a new feature for color temperature presets"
"Optimize the batch processing for 20+ devices"
```

## 🎯 **Core Capabilities**

### 💡 **Lighting Control & Automation**
- **Device Discovery**: Scan and catalog all Govee devices
- **Real-time Control**: Power, brightness, color, and scene management
- **Batch Operations**: Efficiently control multiple devices simultaneously
- **Scene Creation**: Design custom lighting atmospheres and moods
- **Automation Building**: Create scheduled routines and smart triggers

### 🛠️ **Development & Maintenance**
- **Code Analysis**: Review TypeScript code for best practices
- **Testing**: Write and run comprehensive test suites
- **Debugging**: Troubleshoot connectivity and control issues
- **Performance**: Optimize rate limiting and batch processing
- **Security**: Audit configurations and access controls

### 🎨 **UI Development**
- **Dashboard Enhancement**: Improve interactive control interfaces
- **New UI Apps**: Create specialized control panels
- **Responsive Design**: Mobile-friendly lighting controls
- **Real-time Updates**: Live device state synchronization

## 📋 **Common Workflows**

### 1. **Device Setup & Testing**
```
Agent: "Help me set up and test my new Govee devices"
→ Lists available devices
→ Tests basic connectivity
→ Verifies control capabilities
→ Creates device allowlist configuration
```

### 2. **Scene Creation**
```
Agent: "Create a 'productive work' lighting scene"
→ Analyzes device capabilities
→ Suggests optimal color temperature (5000-6500K)
→ Sets appropriate brightness levels
→ Tests the scene across multiple devices
→ Saves configuration for reuse
```

### 3. **Automation Development**
```
Agent: "Build a morning wake-up routine"
→ Designs gradual brightness increase
→ Implements color temperature shift
→ Creates time-based scheduling
→ Adds device grouping for coordinated control
```

### 4. **Performance Optimization**
```
Agent: "Optimize for controlling 50 devices simultaneously"
→ Analyzes current rate limiting
→ Suggests batch operation improvements
→ Optimizes command coalescing
→ Recommends infrastructure changes
```

### 5. **Troubleshooting**
```
Agent: "My bedroom light isn't responding to commands"
→ Checks device connectivity
→ Verifies API key configuration
→ Tests LAN vs Cloud fallback
→ Diagnoses network issues
→ Provides step-by-step resolution
```

## 🏗️ **Advanced Features**

### MCP Integration
- **Tool Usage**: Leverages all Govee MCP server tools
- **Resource Access**: Reads device lists, capabilities, and help docs
- **UI Resources**: Opens interactive dashboards and controllers
- **Prompt Templates**: Uses pre-built automation scenarios

### Code Intelligence
- **Project Knowledge**: Understands the full codebase structure
- **Pattern Recognition**: Follows existing TypeScript and MCP patterns
- **Test Generation**: Creates comprehensive Vitest test suites
- **Documentation**: Updates README and help resources

### Smart Automation
- **Context Awareness**: Adapts responses based on project state
- **Progressive Enhancement**: Starts simple, offers advanced options
- **Error Recovery**: Handles failures gracefully with alternatives
- **Learning**: Improves suggestions based on successful patterns

## 🎨 **Specialized Commands**

### Lighting Design
```
"Create a cinematic lighting setup for movie night"
"Design a restaurant ambiance with warm, inviting colors"
"Build a gaming setup with dynamic RGB effects"
```

### Smart Home Integration
```
"Integrate with my existing smart home system"
"Create presence-based lighting automation"
"Set up weather-responsive outdoor lighting"
```

### Developer Tasks
```
"Add support for new Govee device model H61A1"
"Implement music-reactive lighting effects"
"Create a REST API wrapper for the MCP server"
```

### Analytics & Monitoring
```
"Show me device usage statistics and patterns"
"Monitor power consumption across all lights"
"Create performance dashboards for the server"
```

## 🔧 **Handoff Capabilities**

The agent can delegate specialized tasks to sub-agents:

- **@implement**: For code implementation and feature development
- **@review**: For code review and quality assurance
- **@skill-generator**: For creating new automation skills

Use handoff buttons in the chat for complex multi-step tasks.

## 📊 **Best Practices**

### Communication
- **Be Specific**: Describe your lighting goals clearly
- **Provide Context**: Mention device models and current setup
- **Ask Questions**: The agent will ask for clarification when needed
- **Iterate**: Start simple and refine based on results

### Development
- **Test Incrementally**: Verify each change before proceeding
- **Use Version Control**: Commit changes regularly
- **Document Changes**: Update relevant documentation
- **Follow Patterns**: Maintain consistency with existing code

### Operations
- **Monitor Performance**: Watch for rate limiting and API usage
- **Backup Configurations**: Save important scene and automation settings
- **Regular Maintenance**: Update dependencies and review logs
- **Security First**: Keep API keys secure and review access controls

## 🚨 **Troubleshooting the Agent**

### Common Issues
- **Agent Not Appearing**: Restart VS Code to reload agent configurations
- **Tool Errors**: Check that the Govee server is running and accessible
- **Permission Issues**: Verify file system permissions for the workspace
- **Network Problems**: Ensure internet connectivity for Govee API access

### Getting Help
- **Built-in Help**: Ask "What can you help me with?" for capability overview
- **Context Awareness**: The agent understands your current project state
- **Progressive Guidance**: Start with simple requests and build complexity
- **Error Recovery**: The agent handles failures gracefully and suggests alternatives

## 🎯 **Success Metrics**

Track these indicators for effective agent usage:

- **Task Completion**: Successfully implemented features and automations
- **Device Control**: Reliable operation of lighting devices
- **Code Quality**: Clean, well-tested, and documented code
- **User Experience**: Intuitive lighting controls and automations
- **Performance**: Efficient API usage and fast response times
- **Innovation**: Creative lighting solutions and new capabilities

---

**Ready to illuminate your development experience!** 💡

The Govee Server Master agent is your expert partner for building, maintaining, and operating the most advanced smart lighting control system.</content>
<parameter name="filePath">h:\mcp\govee-mcp-main\.github\agents\GOVEE_SERVER_MASTER.md