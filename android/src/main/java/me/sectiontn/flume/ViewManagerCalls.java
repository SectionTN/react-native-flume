package me.sectiontn.flume;

import android.view.View;
import androidx.annotation.Nullable;
import com.facebook.react.touch.JSResponderHandler;
import com.facebook.react.uimanager.ReactStylesDiffMap;
import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.uimanager.ViewManager;

// In Java, since JSResponderHandler is internal to React Native's Kotlin.
final class ViewManagerCalls {
  private ViewManagerCalls() {}

  // Without an id React's touch handling looks past the view and finds the list, as for every other view of a row.
  static <V extends View> V create(ViewManager<V, ?> manager, ThemedReactContext context, @Nullable ReactStylesDiffMap props) {
    return manager.createView(View.NO_ID, context, props, null, new JSResponderHandler());
  }
}
