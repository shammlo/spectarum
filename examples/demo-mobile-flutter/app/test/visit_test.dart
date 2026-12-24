// The visit form's parts as the driver meets them, and the category form's question before Back
// drops what was typed.
import 'package:flutter/semantics.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:spectarum_demo_flutter/main.dart';

import 'semantics.dart';

Future<void> open(WidgetTester tester, String link) async {
  await tester.pumpWidget(const DemoApp());
  await tester.tap(find.text(link));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('every part of the visit form has the id the specs use', (
    tester,
  ) async {
    // Tall enough to show the whole form: what is off the screen is not in the tree.
    tester.view.physicalSize = const Size(1200, 4800);
    addTearDown(tester.view.resetPhysicalSize);
    final handle = tester.ensureSemantics();
    await open(tester, 'Book a visit');
    for (final id in ['day', 'time', 'reminder', 'brief', 'photo', 'submit']) {
      expect(
        hasInside(withId(tester, id).single, SemanticsFlag.isButton),
        isTrue,
        reason: id,
      );
    }
    for (final id in ['guests', 'phone', 'colour']) {
      expect(
        hasInside(withId(tester, id).single, SemanticsFlag.isTextField),
        isTrue,
        reason: id,
      );
    }
    for (final id in ['topics-sales', 'topics-support', 'topics-press']) {
      expect(
        hasInside(withId(tester, id).single, SemanticsFlag.hasCheckedState),
        isTrue,
        reason: id,
      );
    }
    expect(
      hasInside(
        withId(tester, 'newsletter').single,
        SemanticsFlag.hasToggledState,
      ),
      isTrue,
    );
    await tester.tap(find.text('Book'));
    await tester.pumpAndSettle();
    expect(labelsIn(withId(tester, 'day-error').single), 'Pick a day');
    expect(labelsIn(withId(tester, 'time-error').single), 'Pick a time');
    handle.dispose();
  });

  testWidgets('Back asks before it drops a category that was typed', (
    tester,
  ) async {
    await open(tester, 'New category');
    await tester.enterText(find.byType(EditableText).first, 'Books');
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('Discard changes?'), findsOneWidget);
    await tester.tap(find.text('Keep editing'));
    await tester.pumpAndSettle();
    expect(find.text('Books'), findsOneWidget);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    await tester.tap(find.text('Discard'));
    await tester.pumpAndSettle();
    expect(find.text('Create your account'), findsOneWidget);
  });
}
