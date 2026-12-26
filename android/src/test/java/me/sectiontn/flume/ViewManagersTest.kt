package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ViewManagersTest {
  private class Registry
  private open class Manager(private val count: Int, private val anyName: Registry)
  private class SubManager : Manager(1, Registry())

  @Test
  fun aFieldIsFoundByItsTypeWhateverItsName() {
    assertEquals("anyName", ViewManagers.fieldOf(Manager::class.java, Registry::class.java)?.name)
  }

  @Test
  fun aFieldOfTheParentClassIsFound() {
    assertEquals("anyName", ViewManagers.fieldOf(SubManager::class.java, Registry::class.java)?.name)
  }

  @Test
  fun noFieldOfTheTypeIsNull() {
    assertNull(ViewManagers.fieldOf(Registry::class.java, Manager::class.java))
  }
}
