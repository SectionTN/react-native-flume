#pragma once

#include <folly/dynamic.h>

#include "core/Value.h"

namespace flume {

// A worklet's value as React Native's native side takes props.
inline folly::dynamic toDynamic(const Value& value) {
  switch (value.kind()) {
    case Value::Kind::Null: return nullptr;
    case Value::Kind::Bool: return value.asBool();
    case Value::Kind::Number: return value.asNumber();
    case Value::Kind::String: return value.asString();
    case Value::Kind::Array: {
      folly::dynamic items = folly::dynamic::array;
      for (const auto& item : value.asArray()) items.push_back(toDynamic(item));
      return items;
    }
    case Value::Kind::Object: {
      folly::dynamic entries = folly::dynamic::object;
      for (const auto& [name, entry] : value.asObject()) entries[name] = toDynamic(entry);
      return entries;
    }
  }
  return nullptr;
}

}  // namespace flume
