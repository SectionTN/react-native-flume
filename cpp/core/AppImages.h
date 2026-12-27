#pragma once

#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>

namespace flume {

struct AppImage {
  std::string uri;
  float width = 0;  // 0 when the app does not know it
  float height = 0;
};

// The images an app ships with, by the number `require` gives each on JS. JS adds them, and cells find them on any thread.
class AppImages {
 public:
  void add(int number, AppImage image) {
    std::lock_guard<std::mutex> lock(mutex_);
    images_.insert_or_assign(number, std::move(image));
  }

  std::optional<AppImage> find(int number) const {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = images_.find(number);
    return it == images_.end() ? std::nullopt : std::optional(it->second);
  }

 private:
  mutable std::mutex mutex_;
  std::unordered_map<int, AppImage> images_;
};

}  // namespace flume
