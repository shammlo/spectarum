// The sign-in form, opened by its deep link, as the driver meets it.
import 'package:flutter/semantics.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:spectarum_demo_flutter/main.dart';

import 'semantics.dart';

void main() {
  testWidgets('a deep link opens the sign-in form, whose parts have ids', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    await tester.pumpWidget(const DemoApp());
    final context = tester.element(find.byType(HomePage));
    Navigator.of(context).pushNamed('spectarum-demo://app/sign-in');
    await tester.pumpAndSettle();
    for (final id in ['email', 'password']) {
      expect(
        withId(
          tester,
          id,
        ).single.getSemanticsData().hasFlag(SemanticsFlag.isTextField),
        isTrue,
        reason: id,
      );
    }
    final submit = withId(tester, 'submit').single;
    expect(hasInside(submit, SemanticsFlag.isButton), isTrue);
    expect(labelsIn(submit), 'Sign in');
    handle.dispose();
  });
}
