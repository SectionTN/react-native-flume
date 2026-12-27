package me.sectiontn.flume

import android.content.Context
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.drawee.drawable.ScalingUtils
import com.facebook.drawee.generic.GenericDraweeHierarchy
import com.facebook.drawee.generic.GenericDraweeHierarchyBuilder
import com.facebook.drawee.generic.RoundingParams
import com.facebook.drawee.view.SimpleDraweeView
import com.facebook.imagepipeline.common.ResizeOptions
import com.facebook.imagepipeline.request.ImageRequestBuilder
import com.facebook.react.bridge.Arguments
import com.facebook.react.modules.fresco.ReactNetworkImageRequest
import com.facebook.react.views.imagehelper.ImageSource

// The bitmap fills the padding, set to the content insets, so a border draws beside it as in React Native's iOS Image.
class FlumeImageView(context: Context, hierarchy: GenericDraweeHierarchy) : SimpleDraweeView(context, hierarchy) {
  fun setInsets(left: Int, top: Int, right: Int, bottom: Int) {
    if (left != paddingLeft || top != paddingTop || right != paddingRight || bottom != paddingBottom) {
      setPadding(left, top, right, bottom)
    }
  }
}

// Same Fresco pipeline and caches as <Image>; no fade on load, for parity with iOS.
object FlumeImages {
  fun create(context: Context): FlumeImageView {
    val hierarchy = GenericDraweeHierarchyBuilder(context.resources)
      .setFadeDuration(0)
      .setActualImageScaleType(ScalingUtils.ScaleType.CENTER_CROP)
      .build()
    return FlumeImageView(context, hierarchy)
  }

  fun bind(view: FlumeImageView, spec: ImageSpec) {
    val hierarchy = view.hierarchy
    // Kotlin 2.2 reads actualImageScaleType as a val, so the setter is called directly.
    hierarchy.setActualImageScaleType(
      when (spec.resizeMode) {
        1 -> ScalingUtils.ScaleType.FIT_CENTER
        2 -> ScalingUtils.ScaleType.FIT_XY
        3 -> ScalingUtils.ScaleType.CENTER
        else -> ScalingUtils.ScaleType.CENTER_CROP
      },
    )
    hierarchy.setActualImageColorFilter(spec.tintColor?.let { PorterDuffColorFilter(it, PorterDuff.Mode.SRC_IN) })
    val r = spec.radiiPx
    hierarchy.roundingParams = if (r.any { it > 0f }) RoundingParams.fromCornersRadii(r[0], r[1], r[2], r[3]) else null
    // A release build names an image of the app by its drawable, without a scheme, which React Native's own class resolves.
    val builder = ImageRequestBuilder.newBuilderWithSource(ImageSource(view.context, spec.uri).uri)
    if (spec.widthPx > 0 && spec.heightPx > 0) builder.resizeOptions = ResizeOptions(spec.widthPx, spec.heightPx)
    // Headers ride on React Native's own request type, which its Fresco fetcher reads.
    val request = if (spec.headers.isEmpty()) builder.build()
    else ReactNetworkImageRequest.fromBuilderWithHeaders(builder, Arguments.makeNativeMap(spec.headers as Map<String, Any?>))
    view.controller = Fresco.newDraweeControllerBuilder()
      .setImageRequest(request)
      .setOldController(view.controller)
      .build()
  }
}
