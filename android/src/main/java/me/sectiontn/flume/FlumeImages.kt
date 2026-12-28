package me.sectiontn.flume

import android.content.Context
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.drawable.Animatable
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.drawee.controller.BaseControllerListener
import com.facebook.drawee.drawable.ScalingUtils
import com.facebook.drawee.generic.GenericDraweeHierarchy
import com.facebook.drawee.generic.GenericDraweeHierarchyBuilder
import com.facebook.drawee.generic.RoundingParams
import com.facebook.drawee.view.SimpleDraweeView
import com.facebook.imagepipeline.common.ResizeOptions
import com.facebook.imagepipeline.image.ImageInfo
import com.facebook.imagepipeline.request.ImageRequestBuilder
import com.facebook.react.bridge.Arguments
import com.facebook.react.modules.fresco.ReactNetworkImageRequest
import com.facebook.react.views.imagehelper.ImageSource

// The bitmap fills the padding, set to the content insets, so a border draws beside it as in React Native's iOS Image.
class FlumeImageView(context: Context, hierarchy: GenericDraweeHierarchy) : SimpleDraweeView(context, hierarchy) {
  // The load of the image it shows, when somebody listens to it.
  var load: Load? = null

  // What was told of it, as the image loads again for another size or tint of the view.
  class Load(val id: String, val uri: String) {
    var started = false
    var ended = false
  }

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

  fun bind(view: FlumeImageView, spec: ImageSpec, tell: (ImageNews) -> Unit = {}) {
    val load = spec.id?.let { id -> view.load?.takeIf { it.id == id && it.uri == spec.uri } ?: FlumeImageView.Load(id, spec.uri) }
    view.load = load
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
    // onLoad tells the size of the photo itself, so one that somebody listens to is not made smaller, as in React Native.
    if (load == null && spec.widthPx > 0 && spec.heightPx > 0) builder.resizeOptions = ResizeOptions(spec.widthPx, spec.heightPx)
    // Headers ride on React Native's own request type, which its Fresco fetcher reads.
    val request = if (spec.headers.isEmpty()) builder.build()
    else ReactNetworkImageRequest.fromBuilderWithHeaders(builder, Arguments.makeNativeMap(spec.headers as Map<String, Any?>))
    view.controller = Fresco.newDraweeControllerBuilder()
      .setImageRequest(request)
      .setOldController(view.controller)
      .setControllerListener(load?.let { listener(view, it, tell) })
      .build()
  }

  // A view can show another image by the time one is there.
  private fun listener(view: FlumeImageView, load: FlumeImageView.Load, tell: (ImageNews) -> Unit) = object : BaseControllerListener<ImageInfo>() {
    private fun say(stage: ImageStage, width: Int = 0, height: Int = 0, error: String = "") {
      val known = if (stage == ImageStage.STARTED) load.started else load.ended
      if (view.load !== load || known) return
      if (stage == ImageStage.STARTED) load.started = true else load.ended = true
      tell(ImageNews(load.id, stage, width, height, error))
    }

    override fun onSubmit(request: String, callerContext: Any?) = say(ImageStage.STARTED)

    override fun onFinalImageSet(request: String, imageInfo: ImageInfo?, animatable: Animatable?) =
      say(ImageStage.LOADED, imageInfo?.width ?: 0, imageInfo?.height ?: 0)

    override fun onFailure(request: String, throwable: Throwable) = say(ImageStage.FAILED, error = throwable.message.orEmpty())
  }
}
