#import <UIKit/UIKit.h>

#import "FLMImageView.h"
#import "FLMPressTouch.h"
#include "adapter/CellTree.h"

@class FLMNativeSource;
@class FLMPartBox;
@class FLMPressableView;
@class FLMRowParts;

// The cell tree's views on UIKit, built under a root view that fills the container.
class FLMCellViews final : public flume::CellViews {
 public:
  explicit FLMCellViews(UIView *container);

  flume::ViewHandle root() override;
  flume::ViewHandle create(flume::ViewKind kind) override;
  void add(flume::ViewHandle parent, flume::ViewHandle child, int index) override;
  void remove(flume::ViewHandle parent, flume::ViewHandle child) override;
  void move(flume::ViewHandle parent, flume::ViewHandle child, int index) override;
  void removeAll() override;
  void frame(flume::ViewHandle view, float x, float y, float width, float height) override;
  void viewStyle(flume::ViewHandle view, const flume::ViewStyleSpec &style) override;
  void sides(flume::ViewHandle view, const flume::SidesSpec &sides) override;
  void clip(flume::ViewHandle view, bool clips) override;
  void transform(flume::ViewHandle view, const flume::Matrix &matrix) override;
  void text(flume::ViewHandle view, const flume::TextSpec &text, float insetLeft, float insetTop, float insetRight) override;
  void image(flume::ViewHandle view, const flume::ImageSpec &image) override;
  void imageInsets(flume::ViewHandle view, float left, float top, float right, float bottom) override;
  void pressable(flume::ViewHandle view, const std::string &pressId, float pressedOpacity,
                 const std::array<float, 4> &hitSlop, bool takesLong) override;
  void pressRules(flume::ViewHandle view, int link, const flume::PressRules &rules) override;
  void native(flume::ViewHandle view, const std::string &name, const flume::Value &props) override;
  void part(flume::ViewHandle view, int part) override;
  void accessibility(flume::ViewHandle view, const std::optional<std::string> &label, const flume::Access &access) override;
  void layout(const std::string &layoutId, const std::array<float, 4> &frame) override;
  void textLinks(flume::ViewHandle view, const std::vector<flume::TextLink> &links) override;
  void textLines(const std::string &linesId, const std::vector<float> &lines) override;

  void withoutNativeViews(void (^block)(void));  // runs the block with the native views out of the cell

  bool hasParts() const { return parts_.count > 0; }
  NSArray<FLMPartBox *> *parts() const { return parts_.allObjects; }  // the places of React parts in the tree

  // Of a cell.pressable that is the row itself, nil for another row.
  NSString *rowPressId = nil;
  CGFloat rowPressedOpacity = 1;
  BOOL rowTakesLong = YES;
  flume::PressRules rowRules;
  void (^endRowPress)(void) = nil;  // before the row has another id

  FLMRowParts *rowParts = nil;  // the list's, before its first part
  FLMNativeSource *nativeSource = nil;  // the list's, before its first native view
  FLMPressBlock onPress = nil;  // given to every pressable the tree creates
  FLMPlaceBlock placeOfTouch = nil;
  BOOL (^takesLongPress)(void) = nil;  // this too
  void (^onImage)(NSString *imageId, FLMImageStage stage, CGSize size, NSString *error) = nil;  // and to every image
  void (^onLayout)(NSString *layoutId, CGRect frame) = nil;
  void (^onTextLines)(NSString *linesId, const std::vector<float> &lines) = nil;

 private:
  __weak UIView *root_;
  NSHashTable *natives_;  // the FLMNativeViews in the tree, weak
  NSHashTable<FLMPartBox *> *parts_;  // weak too
  NSMutableSet<UIView *> *pending_;  // created views not yet in the tree, kept alive until added
};
