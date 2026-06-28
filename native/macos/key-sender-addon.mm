#include <node_api.h>

#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Carbon/Carbon.h>

#include <string>
#include <unistd.h>
#include <vector>

namespace {

napi_value Boolean(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

bool GetOptionalBool(napi_env env, napi_value value, bool fallback) {
  napi_valuetype type;
  napi_typeof(env, value, &type);
  if (type != napi_boolean) return fallback;
  bool result = fallback;
  napi_get_value_bool(env, value, &result);
  return result;
}

std::string GetString(napi_env env, napi_value value) {
  size_t length = 0;
  napi_get_value_string_utf8(env, value, nullptr, 0, &length);
  std::vector<char> buffer(length + 1);
  napi_get_value_string_utf8(env, value, buffer.data(), buffer.size(), &length);
  return std::string(buffer.data(), length);
}

bool CurrentProcessTrusted(bool prompt) {
  if (!prompt) return AXIsProcessTrusted();

  NSDictionary *options = @{
    (__bridge id)kAXTrustedCheckOptionPrompt: @YES
  };
  return AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)options);
}

napi_value RunningApplicationObject(napi_env env, NSRunningApplication *application, NSString *fallbackName = nil) {
  napi_value result;
  napi_create_object(env, &result);

  NSString *bundleId = application.bundleIdentifier ?: @"";
  NSString *name = application.localizedName ?: fallbackName ?: bundleId;
  pid_t pid = application.processIdentifier;

  napi_value bundleValue;
  napi_create_string_utf8(env, bundleId.UTF8String, NAPI_AUTO_LENGTH, &bundleValue);
  napi_set_named_property(env, result, "bundleId", bundleValue);

  napi_value nameValue;
  napi_create_string_utf8(env, name.UTF8String, NAPI_AUTO_LENGTH, &nameValue);
  napi_set_named_property(env, result, "name", nameValue);

  napi_value pidValue;
  napi_create_int32(env, static_cast<int32_t>(pid), &pidValue);
  napi_set_named_property(env, result, "pid", pidValue);

  return result;
}

CGEventRef CreateKeyEvent(CGEventSourceRef source, CGKeyCode keyCode, bool down, CGEventFlags flags = 0) {
  CGEventRef event = CGEventCreateKeyboardEvent(source, keyCode, down);
  if (event && flags != 0) {
    CGEventSetFlags(event, flags);
  }
  return event;
}

napi_value IsTrusted(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  const bool prompt = argc >= 1 ? GetOptionalBool(env, args[0], false) : false;
  return Boolean(env, CurrentProcessTrusted(prompt));
}

napi_value ActivateApplication(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  if (argc < 1) return Boolean(env, false);

  const std::string bundle = GetString(env, args[0]);
  int32_t pid = -1;
  if (argc >= 2) {
    napi_get_value_int32(env, args[1], &pid);
  }

  NSRunningApplication *target = nil;
  if (pid > 0) {
    target = [NSRunningApplication runningApplicationWithProcessIdentifier:(pid_t)pid];
  }

  if (!target && !bundle.empty()) {
    NSString *bundleId = [NSString stringWithUTF8String:bundle.c_str()];
    NSArray<NSRunningApplication *> *apps = [NSRunningApplication runningApplicationsWithBundleIdentifier:bundleId];
    target = apps.firstObject;
  }

  if (!target) return Boolean(env, false);

  BOOL activated = [target activateWithOptions:NSApplicationActivateIgnoringOtherApps];
  return Boolean(env, activated == YES);
}

napi_value FrontmostApplication(napi_env env, napi_callback_info info) {
  NSRunningApplication *frontmost = NSWorkspace.sharedWorkspace.frontmostApplication;
  if (frontmost && frontmost.bundleIdentifier.length > 0) {
    return RunningApplicationObject(env, frontmost);
  }

  CFArrayRef windowList = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID);
  NSArray *windows = CFBridgingRelease(windowList);
  for (NSDictionary *window in windows) {
    NSNumber *layer = window[(id)kCGWindowLayer];
    if (layer && layer.integerValue != 0) continue;

    NSNumber *pidNumber = window[(id)kCGWindowOwnerPID];
    if (!pidNumber) continue;

    NSRunningApplication *application = [NSRunningApplication runningApplicationWithProcessIdentifier:pidNumber.intValue];
    if (application && application.bundleIdentifier.length > 0) {
      NSString *ownerName = window[(id)kCGWindowOwnerName];
      return RunningApplicationObject(env, application, ownerName);
    }
  }

  napi_value nullValue;
  napi_get_null(env, &nullValue);
  return nullValue;
}

napi_value PostCommandKeyCode(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  if (argc < 1) return Boolean(env, false);
  if (!CurrentProcessTrusted(false)) return Boolean(env, false);

  int32_t keyCode = -1;
  napi_get_value_int32(env, args[0], &keyCode);
  if (keyCode < 0) return Boolean(env, false);

  CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
  if (!source) return Boolean(env, false);

  CGEventRef commandDown = CreateKeyEvent(source, kVK_Command, true);
  CGEventRef keyDown = CreateKeyEvent(source, static_cast<CGKeyCode>(keyCode), true, kCGEventFlagMaskCommand);
  CGEventRef keyUp = CreateKeyEvent(source, static_cast<CGKeyCode>(keyCode), false, kCGEventFlagMaskCommand);
  CGEventRef commandUp = CreateKeyEvent(source, kVK_Command, false);

  if (!commandDown || !keyDown || !keyUp || !commandUp) {
    if (commandDown) CFRelease(commandDown);
    if (keyDown) CFRelease(keyDown);
    if (keyUp) CFRelease(keyUp);
    if (commandUp) CFRelease(commandUp);
    CFRelease(source);
    return Boolean(env, false);
  }

  CGEventPost(kCGHIDEventTap, commandDown);
  usleep(12'000);
  CGEventPost(kCGHIDEventTap, keyDown);
  usleep(12'000);
  CGEventPost(kCGHIDEventTap, keyUp);
  usleep(12'000);
  CGEventPost(kCGHIDEventTap, commandUp);

  CFRelease(commandDown);
  CFRelease(keyDown);
  CFRelease(keyUp);
  CFRelease(commandUp);
  CFRelease(source);

  return Boolean(env, true);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor descriptors[] = {
    { "isTrusted", nullptr, IsTrusted, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "frontmostApplication", nullptr, FrontmostApplication, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "activateApplication", nullptr, ActivateApplication, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "postCommandKeyCode", nullptr, PostCommandKeyCode, nullptr, nullptr, nullptr, napi_default, nullptr }
  };
  napi_define_properties(env, exports, sizeof(descriptors) / sizeof(descriptors[0]), descriptors);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
