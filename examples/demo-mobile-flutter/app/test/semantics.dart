import 'package:flutter/semantics.dart';
import 'package:flutter_test/flutter_test.dart';

/// Every node of the semantics tree: what Flutter hands to Android's accessibility layer, where
/// UiAutomator2 (and so Appium) reads it. An identifier shows there as the node's resource-id.
List<SemanticsNode> semanticsNodes(WidgetTester tester) {
  final nodes = <SemanticsNode>[];
  void walk(SemanticsNode node) {
    nodes.add(node);
    node.visitChildren((child) {
      walk(child);
      return true;
    });
  }

  walk(tester.binding.pipelineOwner.semanticsOwner!.rootSemanticsNode!);
  return nodes;
}

/// The nodes that carry `id`, outermost first.
List<SemanticsNode> withId(WidgetTester tester, String id) =>
    semanticsNodes(tester)
        .where((n) => n.getSemanticsData().identifier == id)
        .toList();

/// Whether a node, or one inside it, has `flag`: an identifier on a wrapper still finds the
/// control inside, which is what the driver taps or types into.
bool hasInside(SemanticsNode node, SemanticsFlag flag) {
  if (node.getSemanticsData().hasFlag(flag)) return true;
  var found = false;
  node.visitChildren((child) {
    found = found || hasInside(child, flag);
    return !found;
  });
  return found;
}

/// The label of a node and of the nodes inside it, joined: the text a screen reader reads.
String labelsIn(SemanticsNode node) {
  final labels = <String>[node.getSemanticsData().label];
  node.visitChildren((child) {
    labels.add(labelsIn(child));
    return true;
  });
  return labels.where((l) => l.isNotEmpty).join(' ');
}
